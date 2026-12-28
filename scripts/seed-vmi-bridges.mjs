// Script tạo bucket Supabase Storage `vmi-bridges` (nếu chưa có) và tải toàn bộ 80 tệp WAV câu đệm lên Storage Cloud.
// Không tạo thêm bảng mới trong PostgreSQL để giữ nguyên schema DB chuẩn của nhóm.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendDir = resolve(__dirname, '..');

// Nạp biến môi trường từ backend/.env bằng API gốc của Node 24 trước khi đọc các biến cấu hình.
try {
  process.loadEnvFile?.(resolve(backendDir, '.env'));
} catch {
  // Bỏ qua khi không có tệp .env hoặc khi đã truyền biến môi trường trực tiếp qua --env-file / shell.
}

const BUCKET_NAME = (process.env.VMI_BRIDGE_STORAGE_BUCKET || 'vmi-bridges').trim() || 'vmi-bridges';

// Đọc tham số đường dẫn manifest đã sinh từ synthesize-vmi-bridges.py và cờ --force nếu muốn ghi đè lại toàn bộ.
function parseArgs(argv) {
  const args = { manifest: '/tmp/hireus-vmi-bridges-seed/manifest.json', force: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--manifest' && argv[i + 1]) {
      args.manifest = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--force') {
      args.force = true;
    }
  }
  return args;
}

// Bảo đảm bucket riêng tư `vmi-bridges` đã tồn tại trên Supabase Storage để chứa các tệp WAV câu đệm.
async function ensureStorageBucket(supabase) {
  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) {
    throw new Error(`Không liệt kê được Supabase Storage buckets: ${listErr.message}`);
  }
  if (buckets?.some(b => b.id === BUCKET_NAME || b.name === BUCKET_NAME)) {
    console.log(`[INFO] Bucket Storage "${BUCKET_NAME}" đã tồn tại.`);
    return;
  }
  const { error: createErr } = await supabase.storage.createBucket(BUCKET_NAME, {
    public: false,
    allowedMimeTypes: ['audio/wav', 'audio/x-wav'],
    fileSizeLimit: 2 * 1024 * 1024,
  });
  if (createErr) {
    throw new Error(`Không tạo được bucket "${BUCKET_NAME}": ${createErr.message}`);
  }
  console.log(`[OK] Đã tạo bucket Storage "${BUCKET_NAME}".`);
}

// Liệt kê các tệp WAV đã có sẵn trong hai thư mục vi/ và en/ trên Storage để bỏ qua khi chạy tiếp.
async function listExistingPaths(supabase) {
  const existing = new Set();
  for (const folder of ['vi', 'en']) {
    const { data, error } = await supabase.storage.from(BUCKET_NAME).list(folder, { limit: 200 });
    if (error || !Array.isArray(data)) continue;
    for (const file of data) {
      if (file?.name) existing.add(`${folder}/${file.name}`);
    }
  }
  return existing;
}

// Hàm upload trực tiếp qua Supabase Storage REST API có timeout 60s + retry để ổn định khi mạng chậm.
async function uploadWithRetry(supabaseUrl, secretKey, storagePath, wavBuffer, maxAttempts = 6) {
  const encodedPath = storagePath
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/');
  const uploadUrl = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/${encodeURIComponent(BUCKET_NAME)}/${encodedPath}`;

  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: secretKey,
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'audio/wav',
          'Cache-Control': 'max-age=86400',
          'x-upsert': 'true',
        },
        body: wavBuffer,
        signal: AbortSignal.timeout(60000),
      });
      if (response.ok) return;
      const bodyText = await response.text().catch(() => '');
      lastError = `HTTP ${response.status}: ${bodyText.slice(0, 160)}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    console.warn(`[RETRY ${attempt}/${maxAttempts}] ${storagePath}: ${lastError}`);
    if (attempt < maxAttempts) {
      await new Promise(resolve => setTimeout(resolve, attempt * 1500));
    }
  }
  throw new Error(`Lỗi upload ${storagePath} sau ${maxAttempts} lần thử: ${lastError}`);
}

async function main() {
  const { manifest, force } = parseArgs(process.argv.slice(2));
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim();
  const supabaseSecretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!supabaseUrl || !supabaseSecretKey) {
    throw new Error('Thiếu SUPABASE_URL hoặc SUPABASE_SECRET_KEY trong backend/.env.');
  }

  const items = JSON.parse(await readFile(manifest, 'utf8'));
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error(`Manifest rỗng hoặc không hợp lệ: ${manifest}`);
  }

  const supabase = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  await ensureStorageBucket(supabase);
  const existing = force ? new Set() : await listExistingPaths(supabase);
  if (existing.size > 0) {
    console.log(`[INFO] Đã có sẵn ${existing.size} tệp WAV trong bucket "${BUCKET_NAME}", sẽ bỏ qua để chạy tiếp.`);
  }

  const BATCH_SIZE = 2;
  let processed = 0;
  let skipped = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    await Promise.all(
      chunk.map(async item => {
        if (!force && existing.has(item.storage_path)) {
          processed += 1;
          skipped += 1;
          return;
        }
        const wavBuffer = await readFile(item.local_path);
        await uploadWithRetry(supabaseUrl, supabaseSecretKey, item.storage_path, wavBuffer);
        processed += 1;
      }),
    );
    console.log(`[PROGRESS] Đã xử lý ${processed}/${items.length} tệp WAV (bỏ qua đã có: ${skipped})...`);
  }

  const finalPaths = await listExistingPaths(supabase);
  console.log(`[DONE] Tổng số tệp WAV hiện có trong Supabase Storage "${BUCKET_NAME}": ${finalPaths.size} tệp.`);
}

main().catch(err => {
  console.error('[LỖI]', err.message);
  process.exit(1);
});
