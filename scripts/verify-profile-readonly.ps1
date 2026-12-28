param(
  [string]$ProjectUrl = 'https://vnweiekdhponsnfwgurk.supabase.co',
  [string]$ApiBaseUrl = 'http://localhost:3001'
)

$ErrorActionPreference = 'Stop'

# Xóa bản rõ khỏi bộ nhớ ngay sau khi dựng request Auth và không ghi credentials ra đĩa.
function ConvertFrom-SecurePassword {
  param([Security.SecureString]$SecureValue)
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
  }
}

# Đăng nhập password grant, chỉ trả access token trong bộ nhớ và phân loại lỗi an toàn.
function Get-TestSession {
  param(
    [string]$Label,
    [string]$Email,
    [Security.SecureString]$Password,
    [string]$Url,
    [string]$PublishableKey
  )
  $plainPassword = ConvertFrom-SecurePassword -SecureValue $Password
  try {
    $body = @{
      email = $Email
      password = $plainPassword
    } | ConvertTo-Json -Compress
    $response = Invoke-WebRequest `
      -Method Post `
      -Uri "$Url/auth/v1/token?grant_type=password" `
      -Headers @{ apikey = $PublishableKey; Accept = 'application/json' } `
      -UseBasicParsing `
      -ContentType 'application/json' `
      -Body $body
    $session = $response.Content | ConvertFrom-Json
    if (-not $session.access_token -or -not $session.user.id) {
      throw "$Label : Supabase không trả session hợp lệ."
    }
    # Write-Host tách thông báo khỏi object session để phép gán không biến kết quả thành mảng.
    Write-Host "PASS $Label đăng nhập Supabase Auth"
    return [pscustomobject]@{
      AccessToken = [string]$session.access_token
      UserId = [string]$session.user.id
      Email = [string]$session.user.email
    }
  } catch {
    $responseBody = $_.ErrorDetails.Message
    if ($responseBody -match 'invalid_credentials') {
      throw "$Label : INVALID_CREDENTIALS; xác nhận tài khoản, email confirmation hoặc reset password."
    }
    if ($responseBody -match 'email_not_confirmed') {
      throw "$Label : EMAIL_NOT_CONFIRMED; xác nhận email test trong Supabase Auth."
    }
    if ($responseBody -match 'flow_state_expired|otp_expired') {
      throw "$Label : AUTH_FLOW_EXPIRED; thử đăng nhập lại."
    }
    if ($_.Exception.Response.StatusCode) {
      throw "$Label : Supabase Auth trả HTTP $([int]$_.Exception.Response.StatusCode)."
    }
    throw "$Label : không thể hoàn tất đăng nhập; kiểm tra kết nối Auth."
  } finally {
    $plainPassword = $null
    $body = $null
  }
}

# Gọi Profile API và chỉ giữ status/body trong bộ nhớ để kiểm tra contract.
function Invoke-ProfileGet {
  param([string]$BaseUrl, [string]$Token)
  $headers = @{ Accept = 'application/json' }
  if ($Token) {
    $headers.Authorization = "Bearer $Token"
  }
  try {
    $response = Invoke-WebRequest -Method Get -Uri "$BaseUrl/api/v1/me/profile" -Headers $headers -UseBasicParsing
    return [pscustomobject]@{
      Status = [int]$response.StatusCode
      Body = $response.Content | ConvertFrom-Json
    }
  } catch {
    $status = if ($_.Exception.Response.StatusCode) {
      [int]$_.Exception.Response.StatusCode
    } else { 0 }
    $content = $_.ErrorDetails.Message
    $parsed = $null
    if ($content) {
      try { $parsed = $content | ConvertFrom-Json } catch { $parsed = $null }
    }
    return [pscustomobject]@{ Status = $status; Body = $parsed }
  }
}

# Kiểm tra projection và email của đúng identity mà không in dữ liệu Profile.
function Assert-ProfileIdentity {
  param([string]$Label, $Result, $Identity)
  $properties = @($Result.Body.PSObject.Properties.Name | Sort-Object)
  if ($Result.Status -ne 200 -or ($properties -join ',') -ne 'email,fullName,phone') {
    throw "$Label : Profile API không trả HTTP 200 với đúng ba trường contract."
  }
  if (($null -ne $Result.Body.email -and $Result.Body.email -isnot [string]) -or
      ($null -ne $Result.Body.fullName -and $Result.Body.fullName -isnot [string]) -or
      ($null -ne $Result.Body.phone -and $Result.Body.phone -isnot [string])) {
    throw "$Label : kiểu dữ liệu Profile không đúng contract."
  }
  if ($Result.Body.email -ne $Identity.Email) {
    throw "$Label : email trả về không khớp identity Supabase đã xác minh."
  }
  Write-Host "PASS $Label GET /api/v1/me/profile: HTTP 200, identity khớp"
}

# Giải mã mảng JSON từ PostgREST an toàn trên PowerShell 5.1, tránh lỗi @(... | ConvertFrom-Json) bọc [] thành mảng 1 phần tử.
function ConvertFrom-PostgrestArray {
  param([string]$JsonText)
  if ([string]::IsNullOrWhiteSpace($JsonText)) {
    return ,([object[]]@())
  }
  $parsed = ConvertFrom-Json -InputObject $JsonText
  if ($null -eq $parsed) {
    return ,([object[]]@())
  }
  if ($parsed -is [System.Array]) {
    return ,([object[]]$parsed)
  }
  return ,([object[]]@($parsed))
}

# Đọc đúng một ID qua PostgREST bằng token user; không đọc tên, email hoặc số điện thoại.
function Get-UsersRowVisibility {
  param([string]$Token, [string]$UserId)
  try {
    $response = Invoke-WebRequest `
      -Method Get `
      -Uri "$ProjectUrl/rest/v1/users?id=eq.$UserId&select=id" `
      -Headers @{
        apikey = $publishableKey
        Authorization = "Bearer $Token"
        Accept = 'application/json'
      } `
      -UseBasicParsing
    $rows = ConvertFrom-PostgrestArray -JsonText $response.Content
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Rows = $rows }
  } catch {
    $status = if ($_.Exception.Response.StatusCode) {
      [int]$_.Exception.Response.StatusCode
    } else { 0 }
    return [pscustomobject]@{ Status = $status; Rows = @() }
  }
}

# Đọc duy nhất user_id của user_profiles bằng token thường để thử RLS bảng mở rộng.
function Get-UserProfileRowVisibility {
  param([string]$Token, [string]$UserId)
  try {
    $response = Invoke-WebRequest `
      -Method Get `
      -Uri "$ProjectUrl/rest/v1/user_profiles?user_id=eq.$UserId&select=user_id" `
      -Headers @{
        apikey = $publishableKey
        Authorization = "Bearer $Token"
        Accept = 'application/json'
      } `
      -UseBasicParsing
    $rows = ConvertFrom-PostgrestArray -JsonText $response.Content
    return [pscustomobject]@{ Status = [int]$response.StatusCode; Rows = $rows }
  } catch {
    $status = if ($_.Exception.Response.StatusCode) {
      [int]$_.Exception.Response.StatusCode
    } else { 0 }
    return [pscustomobject]@{ Status = $status; Rows = @() }
  }
}

# Chạy smoke test read-only; script không gọi PATCH, không lưu token và không sửa tài khoản.
try {
  # Nếu không truyền -ProjectUrl tường minh và .env có SUPABASE_URL hợp lệ thì dùng giá trị từ .env.
  if (-not $PSBoundParameters.ContainsKey('ProjectUrl') -and (Test-Path '.env')) {
    $urlLine = Get-Content '.env' | Where-Object { $_ -match '^\s*SUPABASE_URL\s*=' } | Select-Object -First 1
    if ($urlLine) {
      $envUrl = ($urlLine -replace '^\s*SUPABASE_URL\s*=\s*', '').Trim().Trim('"').Trim("'").TrimEnd('/')
      if ($envUrl) { $ProjectUrl = $envUrl }
    }
  }

  $supabaseUrl = [Uri]$ProjectUrl
  $apiUrl = [Uri]$ApiBaseUrl
  if ($supabaseUrl.Scheme -ne 'https' -or $supabaseUrl.Host -ne 'vnweiekdhponsnfwgurk.supabase.co') {
    throw 'ProjectUrl không khớp project Supabase đang hoạt động (vnweiekdhponsnfwgurk.supabase.co).'
  }
  # Cho phép cổng local khác nếu 3001 bận, nhưng không gửi token tới host bên ngoài.
  if ($apiUrl.Host -notin @('localhost', '127.0.0.1') -or
      $apiUrl.Scheme -notin @('http', 'https') -or $apiUrl.Port -lt 1) {
    throw 'ApiBaseUrl chỉ được trỏ tới Backend trên localhost/127.0.0.1.'
  }

  $publishableKey = [Environment]::GetEnvironmentVariable('SUPABASE_PUBLISHABLE_KEY', 'Process')
  if (-not $publishableKey -and (Test-Path '.env')) {
    $envLine = Get-Content '.env' | Where-Object { $_ -match '^\s*SUPABASE_PUBLISHABLE_KEY\s*=' } | Select-Object -First 1
    if ($envLine) {
      $publishableKey = ($envLine -replace '^\s*SUPABASE_PUBLISHABLE_KEY\s*=\s*', '').Trim().Trim('"').Trim("'")
    }
  }
  if (-not $publishableKey -or -not $publishableKey.StartsWith('sb_publishable_')) {
    throw 'Thiếu SUPABASE_PUBLISHABLE_KEY hợp lệ trong process hoặc Backend .env.'
  }

  # Kiểm tra Backend và guard trước khi yêu cầu nhập credentials của hai tài khoản.
  $missing = Invoke-ProfileGet -BaseUrl $ApiBaseUrl -Token $null
  if ($missing.Status -ne 401) { throw "GET không token cần 401, nhận HTTP $($missing.Status)." }
  Write-Host 'PASS GET không token: HTTP 401'

  $invalid = Invoke-ProfileGet -BaseUrl $ApiBaseUrl -Token 'invalid.integration.token'
  if ($invalid.Status -ne 401) { throw "GET token sai cần 401, nhận HTTP $($invalid.Status)." }
  Write-Host 'PASS GET token sai: HTTP 401'

  $emailA = Read-Host 'Email tài khoản test A'
  $passwordA = Read-Host 'Password tài khoản test A' -AsSecureString
  $emailB = Read-Host 'Email tài khoản test B'
  $passwordB = Read-Host 'Password tài khoản test B' -AsSecureString

  $sessionA = Get-TestSession -Label 'User A' -Email $emailA -Password $passwordA -Url $ProjectUrl -PublishableKey $publishableKey
  $sessionB = Get-TestSession -Label 'User B' -Email $emailB -Password $passwordB -Url $ProjectUrl -PublishableKey $publishableKey
  if ($sessionA.UserId -eq $sessionB.UserId) { throw 'Hai email đăng nhập cùng một user; dừng test.' }

  Assert-ProfileIdentity -Label 'User A' -Result (Invoke-ProfileGet -BaseUrl $ApiBaseUrl -Token $sessionA.AccessToken) -Identity $sessionA
  Assert-ProfileIdentity -Label 'User B' -Result (Invoke-ProfileGet -BaseUrl $ApiBaseUrl -Token $sessionB.AccessToken) -Identity $sessionB

  # Đọc hàng của chính mình để xác nhận fixture tồn tại trước khi dùng kết quả rỗng làm bằng chứng RLS.
  $ownA = Get-UsersRowVisibility -Token $sessionA.AccessToken -UserId $sessionA.UserId
  $ownB = Get-UsersRowVisibility -Token $sessionB.AccessToken -UserId $sessionB.UserId
  $otherA = Get-UsersRowVisibility -Token $sessionA.AccessToken -UserId $sessionB.UserId
  $otherB = Get-UsersRowVisibility -Token $sessionB.AccessToken -UserId $sessionA.UserId
  $ownRowsValid = $ownA.Status -eq 200 -and $ownB.Status -eq 200 -and
    @($ownA.Rows).Count -eq 1 -and @($ownB.Rows).Count -eq 1 -and
    [string]$ownA.Rows[0].id -eq $sessionA.UserId -and
    [string]$ownB.Rows[0].id -eq $sessionB.UserId
  if (-not $ownRowsValid) {
    Write-Host 'BLOCKED: chưa xác nhận được hàng public.users riêng của cả hai tài khoản.'
  } elseif ($otherA.Status -eq 200 -and $otherB.Status -eq 200 -and
      @($otherA.Rows).Count -eq 0 -and @($otherB.Rows).Count -eq 0) {
    Write-Host 'PASS RLS read isolation: mỗi user đọc được hàng mình, không thấy hàng user kia.'
  } else {
    throw 'FAIL RLS read isolation: cross-user query không bị lọc như kỳ vọng.'
  }

  if ($ownRowsValid -and $otherA.Status -eq 200 -and $otherB.Status -eq 200 -and
      @($otherA.Rows).Count -eq 0 -and @($otherB.Rows).Count -eq 0) {
    Write-Host 'PASS RLS users read isolation'
  } else {
    throw 'READ-ONLY integration users chưa hoàn tất; xem trạng thái BLOCKED ở trên.'
  }

  # Không suy diễn RLS user_profiles từ kết quả users hoặc từ hai lần gọi /me.
  $profileOwnA = Get-UserProfileRowVisibility -Token $sessionA.AccessToken -UserId $sessionA.UserId
  $profileOwnB = Get-UserProfileRowVisibility -Token $sessionB.AccessToken -UserId $sessionB.UserId
  $profileOtherA = Get-UserProfileRowVisibility -Token $sessionA.AccessToken -UserId $sessionB.UserId
  $profileOtherB = Get-UserProfileRowVisibility -Token $sessionB.AccessToken -UserId $sessionA.UserId
  if ($profileOwnA.Status -eq 404 -or $profileOwnB.Status -eq 404) {
    throw 'BLOCKED RLS user_profiles: bảng user_profiles chưa tồn tại trên remote (cần áp dụng migration 003).'
  }
  $profileOwnValid = $profileOwnA.Status -eq 200 -and $profileOwnB.Status -eq 200 -and
    @($profileOwnA.Rows).Count -eq 1 -and @($profileOwnB.Rows).Count -eq 1 -and
    [string]$profileOwnA.Rows[0].user_id -eq $sessionA.UserId -and
    [string]$profileOwnB.Rows[0].user_id -eq $sessionB.UserId
  if (-not $profileOwnValid) {
    throw 'BLOCKED RLS user_profiles: bảng tồn tại nhưng hai tài khoản test chưa có hàng user_profiles để kết luận RLS isolation.'
  }
  if ($profileOtherA.Status -ne 200 -or $profileOtherB.Status -ne 200 -or
      @($profileOtherA.Rows).Count -ne 0 -or @($profileOtherB.Rows).Count -ne 0) {
    throw 'FAIL RLS user_profiles: truy vấn chéo không bị lọc như kỳ vọng.'
  }
  Write-Host 'PASS RLS user_profiles: mỗi user thấy hàng mình, không thấy hàng user kia.'
  Write-Host 'PASS READ-ONLY integration; không có request PATCH'
} catch {
  Write-Error $_.Exception.Message
  exit 1
} finally {
  $sessionA = $null
  $sessionB = $null
  $passwordA = $null
  $passwordB = $null
  $publishableKey = $null
  $emailA = $null
  $emailB = $null
  $plainPassword = $null
  $body = $null
}
