import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

// Token DI cho tầng lưu trữ tệp PDF (cho phép thay thế bằng mock khi chạy kiểm thử E2E offline).
export const STORAGE_PROVIDER = Symbol('STORAGE_PROVIDER');

// Tên 2 bucket riêng tư dành cho CV và JD tải lên trong Supabase Storage.
export type StorageBucket = 'cv-uploads' | 'jd-uploads';

// Kết quả trả về sau khi lưu tệp PDF lên kho lưu trữ đối tượng.
export interface UploadedPdfObject {
  bucket: StorageBucket;
  storagePath: string;
}

// Giao diện chuẩn hóa cho dịch vụ lưu trữ tệp PDF (Supabase Storage hoặc giả lập khi test).
export interface StorageProvider {
  uploadPdf(
    bucket: StorageBucket,
    userId: string,
    buffer: Buffer,
  ): Promise<UploadedPdfObject>;
  downloadFile(bucket: StorageBucket, storagePath: string): Promise<Buffer>;
  deleteFile(bucket: StorageBucket, storagePath: string): Promise<void>;
}

/**
 * Triển khai lưu trữ tệp PDF trên Supabase Storage bằng khóa máy chủ (`SUPABASE_SECRET_KEY`).
 *
 * Khởi tạo `SupabaseClient` theo kiểu lười (lazy initialization) để ứng dụng hoặc bộ test
 * không bị lỗi ngay lúc boot nếu môi trường local chưa khai báo biến Supabase Storage.
 */
@Injectable()
export class SupabaseStorageProvider implements StorageProvider {
  private client: SupabaseClient | null = null;

  constructor(private readonly configService: ConfigService) {}

  // Khởi tạo hoặc tái sử dụng SupabaseClient khi có yêu cầu thao tác Storage thực tế.
  private getClient(): SupabaseClient {
    if (this.client) {
      return this.client;
    }

    const supabaseUrl = (
      this.configService.get<string>('SUPABASE_URL') ?? ''
    ).trim();
    const supabaseSecretKey = (
      this.configService.get<string>('SUPABASE_SECRET_KEY') ?? ''
    ).trim();

    if (!supabaseUrl || !supabaseSecretKey) {
      throw new InternalServerErrorException(
        'Chưa cấu hình SUPABASE_URL hoặc SUPABASE_SECRET_KEY cho dịch vụ lưu trữ tệp.',
      );
    }

    this.client = createClient(supabaseUrl, supabaseSecretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    return this.client;
  }

  // Tải tệp PDF lên đúng bucket theo đường dẫn cô lập từng người dùng `${userId}/${uuid}.pdf`.
  async uploadPdf(
    bucket: StorageBucket,
    userId: string,
    buffer: Buffer,
  ): Promise<UploadedPdfObject> {
    const client = this.getClient();
    const storagePath = `${userId}/${randomUUID()}.pdf`;

    const { error } = await client.storage
      .from(bucket)
      .upload(storagePath, buffer, {
        contentType: 'application/pdf',
        upsert: false,
      });

    if (error) {
      throw new InternalServerErrorException(
        `Không thể lưu tệp PDF lên kho lưu trữ (${bucket}): ${error.message}`,
      );
    }

    return {
      bucket,
      storagePath,
    };
  }

  // Tải nội dung nhị phân của tệp đã lưu từ Supabase Storage về dạng Buffer.
  async downloadFile(
    bucket: StorageBucket,
    storagePath: string,
  ): Promise<Buffer> {
    const client = this.getClient();
    const { data, error } = await client.storage
      .from(bucket)
      .download(storagePath);

    if (error || !data) {
      const msg = error?.message ?? 'Không tìm thấy tệp trên kho lưu trữ.';
      if (/not found|404|object/i.test(msg)) {
        throw new NotFoundException(
          `Không tìm thấy tệp PDF trong kho lưu trữ (${bucket}).`,
        );
      }
      throw new InternalServerErrorException(
        `Không thể tải tệp từ kho lưu trữ (${bucket}): ${msg}`,
      );
    }

    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  // Xóa tệp trên Supabase Storage (thường dùng khi dọn rollback hoặc người dùng xóa tệp).
  async deleteFile(bucket: StorageBucket, storagePath: string): Promise<void> {
    const client = this.getClient();
    const { error } = await client.storage.from(bucket).remove([storagePath]);

    if (error) {
      throw new InternalServerErrorException(
        `Không thể xóa tệp khỏi kho lưu trữ (${bucket}): ${error.message}`,
      );
    }
  }
}
