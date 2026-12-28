import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

// Các trường lưu trong Profile; email được đọc từ claim Auth, không lưu tại hai bảng này.
export interface StoredProfile {
  fullName: string | null;
  phone: string | null;
}

// Contract persistence nội bộ luôn nhận userId/token đã xác minh từ request context.
export interface ProfileRepository {
  findOwnedProfile(userId: string, accessToken: string): Promise<StoredProfile | null>;
  updateOwnedProfile(
    userId: string,
    accessToken: string,
    changes: Partial<StoredProfile>,
  ): Promise<StoredProfile | null>;
}

// Token DI để đổi mock thật bằng Supabase repository trong kiểm thử.
export const PROFILE_REPOSITORY = Symbol('PROFILE_REPOSITORY');

// Đọc trường phone từ quan hệ embed 1-to-0..1 user_profiles(phone) của PostgREST (object, mảng hoặc null).
function extractExtendedPhone(rawProfiles: unknown): string | null {
  if (Array.isArray(rawProfiles)) {
    const firstRow = rawProfiles[0] as { phone?: unknown } | undefined;
    return typeof firstRow?.phone === 'string' ? firstRow.phone : null;
  }
  if (typeof rawProfiles === 'object' && rawProfiles !== null) {
    const profileRecord = rawProfiles as { phone?: unknown };
    return typeof profileRecord.phone === 'string' ? profileRecord.phone : null;
  }
  return null;
}

// Truy vấn public.users và public.user_profiles bằng client theo người dùng để Supabase RLS vẫn áp dụng.
@Injectable()
export class SupabaseProfileRepository implements ProfileRepository {
  // Dùng factory client stateless; không chia sẻ access token giữa các request.
  constructor(private readonly supabaseService: SupabaseService) {}

  // Lấy full_name từ public.users kết hợp phone từ public.user_profiles qua quan hệ PK/FK;
  // thiếu hàng mở rộng vẫn giữ fullName và trả phone = null, còn lỗi DB/schema sẽ ném exception.
  async findOwnedProfile(
    userId: string,
    accessToken: string,
  ): Promise<StoredProfile | null> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('users')
      .select('full_name, user_profiles(phone)')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      throw new Error('Supabase không đọc được Profile.');
    }
    if (!data) {
      return null;
    }

    const row = data as {
      full_name?: unknown;
      user_profiles?: unknown;
    };

    return {
      fullName: typeof row.full_name === 'string' ? row.full_name : null,
      phone: extractExtendedPhone(row.user_profiles),
    };
  }

  // Cập nhật nguyên tử full_name (public.users) và phone (public.user_profiles) qua RPC SECURITY INVOKER.
  // Một transaction duy nhất ngăn cập nhật nửa vời; thiếu hàng public.users trả null để service báo 404.
  async updateOwnedProfile(
    _userId: string,
    accessToken: string,
    changes: Partial<StoredProfile>,
  ): Promise<StoredProfile | null> {
    const client = this.supabaseService.createUserClient(accessToken);
    const updateFullName = Object.prototype.hasOwnProperty.call(changes, 'fullName');
    const updatePhone = Object.prototype.hasOwnProperty.call(changes, 'phone');

    const { data, error } = await client.rpc('update_own_profile', {
      p_update_full_name: updateFullName,
      p_full_name: updateFullName ? (changes.fullName ?? null) : null,
      p_update_phone: updatePhone,
      p_phone: updatePhone ? (changes.phone ?? null) : null,
    });

    if (error) {
      throw new Error('Supabase không cập nhật được Profile.');
    }

    const firstRow = Array.isArray(data)
      ? (data[0] as Record<string, unknown> | undefined)
      : typeof data === 'object' && data !== null
        ? (data as Record<string, unknown>)
        : undefined;

    if (!firstRow) {
      return null;
    }

    return {
      fullName: typeof firstRow.full_name === 'string' ? firstRow.full_name : null,
      phone: typeof firstRow.phone === 'string' ? firstRow.phone : null,
    };
  }
}
