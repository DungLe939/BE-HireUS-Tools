import { Inject, Injectable } from '@nestjs/common';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CONFIG } from './supabase.constants';
import type { SupabaseConfiguration } from './supabase.config';

// Quản lý client không trạng thái dùng JWKS và tạo client riêng theo token từng request.
@Injectable()
export class SupabaseService {
  private readonly authClient: SupabaseClient;

  // Giữ client xác minh tĩnh; không lưu session hay access token giữa các request.
  constructor(
    @Inject(SUPABASE_CONFIG)
    private readonly configuration: SupabaseConfiguration,
  ) {
    this.authClient = createClient(
      configuration.projectUrl,
      configuration.publishableKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      },
    );
  }

  // Supabase SDK xác minh chữ ký qua JWKS hoặc Auth server tùy signing key của project.
  getVerifiedClaims(accessToken: string) {
    return this.authClient.auth.getClaims(accessToken);
  }

  // Client theo request gửi publishable key cùng token người dùng để RLS áp dụng đúng identity.
  createUserClient(accessToken: string): SupabaseClient {
    return createClient(
      this.configuration.projectUrl,
      this.configuration.publishableKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        global: {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
      },
    );
  }
}
