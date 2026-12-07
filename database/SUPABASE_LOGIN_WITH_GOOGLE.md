# Đăng nhập Google với Supabase trong HireUS Next.js

HireUS dùng Next.js App Router, React và TypeScript ở frontend, cùng NestJS ở backend. Hướng dẫn này đi tiếp từ OAuth Client trên Google Cloud và provider Google trong Supabase. Ví dụ dùng PKCE và phiên cookie cho Next.js. Frontend hiện chưa có module auth chung, nên đây là phương án tích hợp để đối chiếu với nhóm trước khi ghép.

## 1. Cập nhật URL cho Next.js

| Cấu hình | Giá trị local |
| --- | --- |
| Google Cloud → Authorized JavaScript origins | Thêm `http://localhost:3000` nếu khai báo origin cho frontend |
| Google Cloud → Authorized redirect URIs | Giữ Callback URL của provider Google trong Supabase, thường là `https://<project-ref>.supabase.co/auth/v1/callback` |
| Supabase → Site URL | `http://localhost:3000` cho project dùng để thử local |
| Supabase → Redirect URLs | Thêm `http://localhost:3000/auth/callback` |

Nếu đang dùng chung Supabase project với app khác, giữ Site URL của app đó và thêm URL callback Next.js vào **Redirect URLs**. Khi deploy, thêm callback HTTPS của frontend, ví dụ `https://app.example.com/auth/callback`. Dùng cùng hostname khi bắt đầu và kết thúc đăng nhập. [Google OAuth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)

## 2. Cài SDK và cấu hình local

Từ thư mục frontend, chạy `npm install @supabase/supabase-js @supabase/ssr`. Đặt `.env.local` cạnh `package.json`, rồi khởi động lại Next.js sau khi thay đổi:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Hai biến `NEXT_PUBLIC_` dành cho URL và publishable key. Giữ Google Client Secret trong Supabase Dashboard và giữ secret/service-role key phía server. `.env.local` được repo frontend bỏ qua qua quy tắc `.env*`.

## 3. Tạo client phía server

Tạo `src/lib/supabase/server.ts`. Server Actions và Route Handlers có thể ghi cookie phiên. Khi đọc phiên trong Server Components, dùng proxy để làm mới cookie theo hướng dẫn SSR. [Cấu hình Supabase SSR cho Next.js](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs)

```ts
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'

export async function createSupabaseServerClient() {
  const jar = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (items) => {
          try {
            for (const { name, value, options } of items) {
              jar.set(name, value, options)
            }
          } catch {
            // Server Component chỉ đọc cookie. Proxy phụ trách làm mới phiên.
          }
        },
      },
    },
  )
}
```

## 4. Tạo callback và nút đăng nhập

Tạo `src/app/auth/callback/route.ts`. Supabase đưa trình duyệt về route này, rồi route đổi mã PKCE lấy phiên và lưu cookie.

```ts
import { type NextRequest, NextResponse } from 'next/server'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  if (code) {
    const supabase = await createSupabaseServerClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.redirect(new URL('/login?error=oauth', request.url))
}
```

Tạo `src/app/login/page.tsx`. Ví dụ dùng `localhost:3000` làm origin cố định khi chạy local. Khi deploy, thay origin bằng URL HTTPS đã khai báo trong Supabase hoặc lấy từ một biến cấu hình server do nhóm quản lý.

```tsx
import { redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { error } = await searchParams

  async function signIn() {
    'use server'
    const client = await createSupabaseServerClient()
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: 'http://localhost:3000/auth/callback' },
    })
    if (error || !data.url) redirect('/login?error=oauth')
    redirect(data.url)
  }

  async function signOut() {
    'use server'
    const client = await createSupabaseServerClient()
    const { error } = await client.auth.signOut({ scope: 'local' })
    if (error) redirect('/login?error=logout')
    redirect('/login')
  }

  return (
    <main>
      <h1>Tài khoản</h1>
      {user && <p>Đã đăng nhập với {user.email}</p>}
      <form action={user ? signOut : signIn}>
        <button type="submit">
          {user ? 'Đăng xuất' : 'Đăng nhập bằng Google'}
        </button>
      </form>
      {error && <p role="alert">
        {error === 'logout' ? 'Chưa đăng xuất được.' : 'Đăng nhập chưa hoàn tất.'}
        {' '}Vui lòng thử lại.
      </p>}
    </main>
  )
}
```

Thêm `src/proxy.ts` và helper cập nhật phiên theo phần **Hook up proxy** trong hướng dẫn Supabase trước khi dùng phiên cho các trang bảo vệ. Proxy chuyển cookie làm mới vào cả request và response. Khi truy cập dữ liệu cá nhân, kiểm tra quyền tại API hoặc bằng RLS theo `auth.uid()`. [Cấu hình Supabase SSR cho Next.js](https://supabase.com/docs/guides/auth/server-side/creating-a-client?framework=nextjs)

## 5. Kiểm tra

1. Chạy `npm run dev` và mở `http://localhost:3000/login`.
2. Đăng nhập Google, xác nhận trình duyệt qua `/auth/callback` và quay về `/login` với email hiển thị. Kiểm tra tài khoản trong **Supabase → Authentication → Users**.
3. Tải lại trang, sau đó đăng xuất và xác nhận nút đăng nhập xuất hiện lại.
4. Nếu gặp `redirect_uri_mismatch`, kiểm tra callback Supabase đã đăng ký bên Google. Nếu về sai trang, kiểm tra `redirectTo` và **Redirect URLs** bên Supabase. Nếu callback đổi mã thất bại, kiểm tra cookie PKCE và thử lại từ cùng hostname đã dùng lúc đăng nhập.
