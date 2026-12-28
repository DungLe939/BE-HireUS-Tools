import { Client, type PoolClient } from 'pg';
import { createHash } from 'node:crypto';

export interface IsolatedE2eDatabaseConfig {
  host: '127.0.0.1';
  port: number;
  user: 'hireus_gr04a6_test_runner';
  password: string;
  database: 'hireus_gr04a6_test';
  clusterName: string;
  systemIdentifier: string;
  authDefinitionSha256: string;
  aclSha256: string;
}

export type IsolatedE2eDatabaseIdentity = Record<string, unknown> & {
  database_name: string;
  user_name: string;
  server_host: string | null;
  server_port: number;
  cluster_name: string;
  system_identifier: string;
  role_creates_db: boolean;
  role_creates_role: boolean;
  has_memberships: boolean;
  owns_objects: boolean;
  can_create_schema: boolean;
  can_connect_other_database: boolean;
  auth_definition: string;
  auth_subject: string | null;
  rls_complete: boolean;
  acl_definition: string;
  role_is_superuser: boolean;
  role_bypasses_rls: boolean;
  owns_public_tables: boolean;
  can_connect: boolean;
  public_schema_usage: boolean;
  auth_schema_usage: boolean;
  auth_users_present: boolean;
  auth_uid_present: boolean;
  anon_role_present: boolean;
  authenticated_role_present: boolean;
  service_role_present: boolean;
};

// Chỉ cho phép E2E dùng database cục bộ riêng và fail-closed trước khi tạo connection nếu env thiếu hoặc lệch.
export function resolveIsolatedE2eDatabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
): IsolatedE2eDatabaseConfig {
  const target = env.DB_TARGET?.trim().toLowerCase();
  const host = env.LOCAL_DB_HOST?.trim();
  const portValue = env.LOCAL_DB_PORT?.trim() || '55432';
  const user = env.LOCAL_DB_USER?.trim();
  const password = env.LOCAL_DB_PASSWORD;
  const database = env.LOCAL_DB_NAME?.trim();
  const port = Number(portValue);

  if (target !== 'local') {
    throw new Error('E2E database preflight: DB_TARGET phải được đặt tường minh là local.');
  }
  if (host !== '127.0.0.1') {
    throw new Error('E2E database preflight: LOCAL_DB_HOST phải là 127.0.0.1.');
  }
  if (port !== 55432) {
    throw new Error('E2E database preflight: LOCAL_DB_PORT không hợp lệ.');
  }
  if (user !== 'hireus_gr04a6_test_runner') {
    throw new Error('E2E database preflight: LOCAL_DB_USER phải là role riêng hireus_gr04a6_test_runner.');
  }
  if (!password) {
    throw new Error('E2E database preflight: LOCAL_DB_PASSWORD cần được cấp qua cấu hình bí mật cục bộ trong process.');
  }
  if (database !== 'hireus_gr04a6_test') {
    throw new Error('E2E database preflight: LOCAL_DB_NAME phải là hireus_gr04a6_test; không cho phép fallback.');
  }

  const aclSha256 = env.E2E_RLS_ACL_SHA256;
  if (!aclSha256 || !/^[a-f0-9]{64}$/.test(aclSha256)) {
    throw new Error('E2E preflight: thiếu ACL/RLS hash đã được DBA duyệt.');
  }
  const systemIdentifier = env.E2E_CLUSTER_SYSTEM_IDENTIFIER;
  if (!systemIdentifier || !/^[0-9]{15,20}$/.test(systemIdentifier)) {
    throw new Error('E2E preflight: thiếu system identifier đã được DBA attest.');
  }
  const clusterName = env.E2E_CLUSTER_NAME;
  const authDefinitionSha256 = env.E2E_AUTH_UID_SHA256;
  if (!clusterName || !/^hireus-gr04a6-[a-f0-9]{32}$/.test(clusterName)) {
    throw new Error('E2E preflight: thiếu cluster provenance đã được DBA xác minh.');
  }
  if (!authDefinitionSha256 || !/^[a-f0-9]{64}$/.test(authDefinitionSha256)) {
    throw new Error('E2E preflight: thiếu hash Auth function đã được DBA duyệt.');
  }
  return { host: '127.0.0.1', port, user: 'hireus_gr04a6_test_runner', password,
    database: 'hireus_gr04a6_test', clusterName, systemIdentifier, authDefinitionSha256, aclSha256 };
}

// Từ chối identity sai, superuser, role bypass RLS hoặc role sở hữu bảng trước khi chạy E2E.
export function assertIsolatedE2eDatabaseIdentity(
  config: IsolatedE2eDatabaseConfig,
  identity: IsolatedE2eDatabaseIdentity | null | undefined,
): void {
  if (
    !identity ||
    typeof identity.acl_definition !== 'string' ||
    createHash('sha256').update(identity.acl_definition ?? '').digest('hex') !== config.aclSha256 ||
    identity.cluster_name !== config.clusterName ||
    identity.system_identifier !== config.systemIdentifier ||
    identity.role_creates_db !== false || identity.role_creates_role !== false ||
    identity.has_memberships !== false || identity.owns_objects !== false ||
    identity.can_create_schema !== false || identity.can_connect_other_database !== false ||
    identity.auth_subject !== null || identity.rls_complete !== true ||
    typeof identity.auth_definition !== 'string' ||
    createHash('sha256').update(identity.auth_definition ?? '').digest('hex') !== config.authDefinitionSha256 ||
    identity.database_name !== config.database ||
    identity.user_name !== config.user ||
    identity.server_host !== config.host ||
    identity.server_port !== config.port ||
    identity.role_is_superuser ||
    identity.role_bypasses_rls ||
    identity.owns_public_tables ||
    !identity.can_connect ||
    !identity.public_schema_usage ||
    !identity.auth_schema_usage ||
    !identity.auth_users_present ||
    !identity.auth_uid_present ||
    !identity.anon_role_present ||
    !identity.authenticated_role_present ||
    !identity.service_role_present
  ) {
    throw new Error('E2E database preflight: identity/privilege/schema check failed; no test suite was started.');
  }
}

// Xác minh PostgreSQL thật bằng SELECT read-only trước khi bất kỳ E2E suite nào khởi tạo AppModule.
export default async function verifyIsolatedE2eDatabase(): Promise<void> {
  const config = resolveIsolatedE2eDatabaseConfig();
  const client = new Client({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    ssl: false,
    connectionTimeoutMillis: 5000,
  });
  let connected = false;
  try {
    await client.connect();
    connected = true;
    await verifyActualE2eConnection(client, config);
    process.stdout.write(
      `[e2e-db-preflight] verified database=${config.database} role=${config.user} host=${config.host} port=${config.port}; superuser/bypassrls/table-owner=false\n`,
    );
  } catch {
    throw new Error('E2E database preflight failed; connection details are redacted and no suite was started.');
  } finally {
    if (connected) await client.end().catch(() => undefined);
  }
}

// Từ chối env bị đổi sau lúc tạo pool; không hiển thị password khi so sánh.
export function assertE2eEnvironmentUnchanged(config: IsolatedE2eDatabaseConfig): void {
  const now = resolveIsolatedE2eDatabaseConfig();
  for (const key of Object.keys(config) as Array<keyof IsolatedE2eDatabaseConfig>) {
    if (now[key] !== config[key]) throw new Error('E2E preflight: environment mutation bị từ chối.');
  }
}

// Kiểm tra metadata trên chính PoolClient sẽ chạy query sau đó, không dùng socket khác.
export async function verifyActualE2eConnection(
  client: Pick<PoolClient, 'query'>,
  config: IsolatedE2eDatabaseConfig,
): Promise<void> {
  const result = await client.query<IsolatedE2eDatabaseIdentity>(`
    SELECT current_database() AS database_name, current_user AS user_name,
      inet_server_addr()::text AS server_host, inet_server_port() AS server_port,
      current_setting('cluster_name') AS cluster_name,
      (SELECT system_identifier::text FROM pg_catalog.pg_control_system()) AS system_identifier,
      r.rolsuper AS role_is_superuser, r.rolbypassrls AS role_bypasses_rls,
      r.rolcreatedb AS role_creates_db, r.rolcreaterole AS role_creates_role,
      EXISTS (SELECT 1 FROM pg_roles parent WHERE parent.oid <> r.oid
        AND pg_has_role(r.oid, parent.oid, 'MEMBER')) AS has_memberships,
      EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relowner=r.oid AND c.relkind IN ('r','p')) AS owns_public_tables,
      EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner=r.oid)
        OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspowner=r.oid)
        OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.proowner=r.oid)
        OR EXISTS (SELECT 1 FROM pg_database d WHERE d.datdba=r.oid) AS owns_objects,
      has_database_privilege(current_database(), 'CREATE')
        OR EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname !~ '^pg_(temp|toast)'
          AND has_schema_privilege(n.oid,'CREATE')) AS can_create_schema,
      EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn
        AND d.datname<>current_database() AND has_database_privilege(d.oid,'CONNECT')) AS can_connect_other_database,
      has_database_privilege(current_database(), 'CONNECT') AS can_connect,
      has_schema_privilege('public','USAGE') AS public_schema_usage,
      has_schema_privilege('auth','USAGE') AS auth_schema_usage,
      to_regclass('auth.users') IS NOT NULL AS auth_users_present,
      to_regprocedure('auth.uid()') IS NOT NULL AS auth_uid_present,
      pg_get_functiondef('auth.uid()'::regprocedure) AS auth_definition,
      auth.uid()::text AS auth_subject,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') AS anon_role_present,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') AS authenticated_role_present,
      EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') AS service_role_present,
      (SELECT count(*)=12 AND bool_and(c.relrowsecurity)
       FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relname = ANY(ARRAY[
         'users','uploaded_cvs','cv_snapshots','uploaded_jds','job_descriptions',
         'matching_analyses','matching_results','matching_requirements',
         'requirement_conditions','cv_evidences','skill_gap_recommendations','recommended_links'])) AS rls_complete
      , (SELECT string_agg(n.nspname||'.'||c.relname||':'||
          coalesce(c.relacl::text,'NULL')||':'||c.relrowsecurity::text||':'||c.relforcerowsecurity::text||':'||
          coalesce((SELECT string_agg(p.polname||':'||p.polcmd||':'||p.polpermissive::text||':'||p.polroles::text||':'||
            coalesce(pg_get_expr(p.polqual,p.polrelid),'NULL')||':'||
            coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'NULL'), '|' ORDER BY p.polname)
            FROM pg_policy p WHERE p.polrelid=c.oid),'NULL'), E'\\n' ORDER BY n.nspname,c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p')) AS acl_definition
    FROM pg_roles r WHERE r.rolname=current_user`);
  assertIsolatedE2eDatabaseIdentity(config, result.rows[0]);
}
