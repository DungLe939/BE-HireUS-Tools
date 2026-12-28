#requires -Version 5.1
<#
.SYNOPSIS
  Sao chép schema public và dữ liệu Supabase về PostgreSQL local để test.
.EXAMPLE
  .\database\scripts\pull_local.ps1
.NOTES
  Lấy Host, Port và User trong thông tin kết nối PostgreSQL của dự án (direct hoặc Session pooler).
  Sao chép .env.example thành .env ở thư mục gốc repo. Điền SUPABASE_DB_HOST, SUPABASE_DB_USER, SUPABASE_DB_PASSWORD và LOCAL_DB_PASSWORD. Các cổng mặc định là 5432, người dùng local mặc định là postgres.
  Đích cố định: hireus trên 127.0.0.1. Cần quyền quản trị PostgreSQL local.
  Mỗi lần chạy thay toàn bộ schema public của bản test bằng một snapshot mới.
  Local mô phỏng auth.users bằng ID hồ sơ. Không sao chép thông tin đăng nhập, ACL hay chủ sở hữu.
  Dùng PostgreSQL local và bộ công cụ cùng phiên bản chính với nguồn hoặc mới hơn.
#>
[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9.-]+$')][string]$SourceHost,
    [ValidatePattern('^[A-Za-z0-9_.-]+$')][string]$SourceUser,
    [ValidateRange(1,65535)][int]$SourcePort=5432,
    [ValidateRange(1,65535)][int]$LocalPort=5432,
    [string]$LocalUser='postgres',
    [string]$PgBin
)
$ErrorActionPreference='Stop'
# Từ backend/database/scripts lùi hai cấp để đọc .env ở thư mục gốc backend (dự phòng vị trí cũ database/.env).
$config=@{}
$databaseDir=Split-Path -Parent $PSScriptRoot
$backendDir=Split-Path -Parent $databaseDir
$envPath=Join-Path $backendDir '.env'
if (!(Test-Path -LiteralPath $envPath -PathType Leaf)) {
    $legacyEnvPath=Join-Path $databaseDir '.env'
    if (Test-Path -LiteralPath $legacyEnvPath -PathType Leaf) { $envPath=$legacyEnvPath }
}
if (Test-Path -LiteralPath $envPath -PathType Leaf) {
    $lineNo=0
    foreach ($line in [IO.File]::ReadAllLines($envPath)) {
        $lineNo++
        if ($line -match '^\s*(#|$)') { continue }
        if ($line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') { throw "Sai cú pháp .env tại dòng $lineNo." }
        $key=$Matches[1]
        $value=$Matches[2].Trim()
        if ($value.Length -ge 2 -and ($value[0] -eq "'" -or $value[0] -eq '"') -and $value[-1] -eq $value[0]) {
            $value=$value.Substring(1,$value.Length-2)
        }
        $config[$key]=$value
    }
} elseif (!$SourceHost -or !$SourceUser) { throw "Cần tạo file .env tại $envPath." }
# Tham số truyền trực tiếp được ưu tiên để các lệnh cũ vẫn chạy được.
if (!$PSBoundParameters.ContainsKey('SourceHost')) { $SourceHost=$config['SUPABASE_DB_HOST'] }
if (!$PSBoundParameters.ContainsKey('SourceUser')) { $SourceUser=$config['SUPABASE_DB_USER'] }
if (!$SourceHost -or !$SourceUser) { throw 'Điền SUPABASE_DB_HOST và SUPABASE_DB_USER trong .env.' }
if (!$PSBoundParameters.ContainsKey('SourcePort') -and $config['SUPABASE_DB_PORT']) { $SourcePort=$config['SUPABASE_DB_PORT'] }
if (!$PSBoundParameters.ContainsKey('LocalPort') -and $config['LOCAL_DB_PORT']) { $LocalPort=$config['LOCAL_DB_PORT'] }
if (!$PSBoundParameters.ContainsKey('LocalUser') -and $config['LOCAL_DB_USER']) { $LocalUser=$config['LOCAL_DB_USER'] }
if (!$PgBin) { $PgBin=$config['PG_BIN'] }
if (!$PgBin) {
    $command=Get-Command pg_dump.exe -ErrorAction SilentlyContinue
    if ($command) { $PgBin=Split-Path $command.Source }
    else {
        $install=Get-ChildItem "$env:ProgramFiles/PostgreSQL" -Directory | Where-Object Name -match '^\d+$' | Sort-Object { [int]$_.Name } -Descending | Select-Object -First 1
        if (!$install) { throw 'Cần cài PostgreSQL hoặc truyền -PgBin.' }
        $PgBin=Join-Path $install.FullName bin
    }
}
# Mọi lỗi tải hoặc nhập đều phải dừng quá trình đồng bộ.
function Invoke-Pg([string]$Tool,[string[]]$Arguments) {
    & (Join-Path $PgBin "$Tool.exe") @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool thất bại (mã $LASTEXITCODE)." }
}
$target='hireus'
$localArgs=@('-X','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-p',"$LocalPort",'-U',$LocalUser)
$tmp=New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('hireus-sync-'+[guid]::NewGuid()))
$archive=Join-Path $tmp.FullName 'public.dump'
$oldSsl=$env:PGSSLMODE
$oldAddr=$env:PGHOSTADDR
$oldPassword=$env:PGPASSWORD
try {
    if ($config.ContainsKey('SUPABASE_DB_PASSWORD')) { $env:PGPASSWORD=$config['SUPABASE_DB_PASSWORD'] }
    $env:PGHOSTADDR=$null
    $env:PGSSLMODE=if ($SourceHost -eq '127.0.0.1') {'prefer'} else {'require'}
    Write-Host 'Đang tải cấu trúc và dữ liệu từ nguồn...'
    Invoke-Pg pg_dump @('-h',$SourceHost,'-p',"$SourcePort",'-U',$SourceUser,'-d','postgres','--schema=public','--format=custom','--no-owner','--no-acl','--file',$archive)
    $env:PGPASSWORD=if ($config.ContainsKey('LOCAL_DB_PASSWORD')) { $config['LOCAL_DB_PASSWORD'] } else { $oldPassword }
    $env:PGSSLMODE='disable'
    $sections=@{}
    foreach ($part in @('pre-data','data','post-data')) {
        $sections[$part]=Join-Path $tmp.FullName "$part.sql"
        Invoke-Pg pg_restore @('--no-owner','--no-acl',"--section=$part",'--file',$sections[$part],$archive)
    }
    # Chỉ ghi vào database chuyên dùng do chính script khởi tạo.
    $exists=Invoke-Pg psql ($localArgs+@('-d','postgres','-Atc',"SELECT 1 FROM pg_database WHERE datname='$target'"))
    if ($exists -ne '1') {
        Invoke-Pg psql ($localArgs+@('-d','postgres','-c',"CREATE DATABASE $target TEMPLATE template0 ENCODING 'UTF8'"))
        Invoke-Pg psql ($localArgs+@('-d',$target,'-c','CREATE SCHEMA hireus_sync_meta; CREATE TABLE hireus_sync_meta.replica_v1(id int PRIMARY KEY); INSERT INTO hireus_sync_meta.replica_v1 VALUES (1)'))
    }
    # Kiểm tra đích, khóa các lần đồng bộ và chuẩn bị phụ thuộc Supabase Auth.
    $setup=@'
SELECT pg_advisory_xact_lock(831702610);
DO $$ BEGIN
 IF current_database() <> 'hireus' OR NOT EXISTS (SELECT FROM hireus_sync_meta.replica_v1 WHERE id=1) THEN
   RAISE EXCEPTION 'Unexpected destination database';
 END IF;
END $$;
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users(id uuid PRIMARY KEY);
DELETE FROM auth.users;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN',r); END IF;
 END LOOP;
END $$;
'@
    if (!(Select-String -LiteralPath $sections['pre-data'] -Pattern '^CREATE SCHEMA "?public"?;' -Quiet)) { $setup+=[Environment]::NewLine+'CREATE SCHEMA public;' }
    $before=Join-Path $tmp.FullName 'before.sql'
    [IO.File]::WriteAllText($before,$setup)
    # Nạp bản chụp và kiểm tra các khóa trong cùng giao dịch. Có lỗi sẽ rollback.
    $ids='INSERT INTO auth.users(id) SELECT id FROM public.users;'
    Invoke-Pg psql ($localArgs+@('-d',$target,'--single-transaction','-q','-f',$before,'-f',$sections['pre-data'],'-f',$sections['data'],'-c',$ids,'-f',$sections['post-data']))
    Write-Host "Đã đồng bộ vào 127.0.0.1:$LocalPort/$target."
} finally {
    $env:PGPASSWORD=$oldPassword
    $env:PGHOSTADDR=$oldAddr
    $env:PGSSLMODE=$oldSsl
    Get-ChildItem -LiteralPath $tmp.FullName -File | Remove-Item
    Remove-Item -LiteralPath $tmp.FullName
}
