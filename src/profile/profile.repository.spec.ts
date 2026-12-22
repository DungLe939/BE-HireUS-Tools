import { SupabaseService } from '../supabase/supabase.service';
import { SupabaseProfileRepository } from './profile.repository';

describe('SupabaseProfileRepository', () => {
  let repository: SupabaseProfileRepository;
  let query: {
    update: jest.Mock;
    select: jest.Mock;
    eq: jest.Mock;
    maybeSingle: jest.Mock;
    upsert: jest.Mock;
  };
  let client: {
    from: jest.Mock;
    rpc: jest.Mock;
  };
  let supabaseService: { createUserClient: jest.Mock };

  // Query builder và RPC mock cho phép kiểm tra hai bảng users + user_profiles, owner filter và rollback.
  beforeEach(() => {
    query = {
      update: jest.fn(),
      select: jest.fn(),
      eq: jest.fn(),
      maybeSingle: jest.fn(),
      upsert: jest.fn(),
    };
    query.update.mockReturnValue(query);
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    client = {
      from: jest.fn().mockReturnValue(query),
      rpc: jest.fn(),
    };
    supabaseService = {
      createUserClient: jest.fn().mockReturnValue(client),
    };
    repository = new SupabaseProfileRepository(
      supabaseService as unknown as SupabaseService,
    );
  });

  // GET đọc full_name từ public.users và phone từ quan hệ embed user_profiles(phone) theo token user.
  it('đọc full_name từ users và phone từ user_profiles dạng object', async () => {
    query.maybeSingle.mockResolvedValue({
      data: {
        full_name: 'Nguyễn An',
        user_profiles: { phone: '0900000000' },
      },
      error: null,
    });

    await expect(
      repository.findOwnedProfile('user-a', 'token-a'),
    ).resolves.toEqual({ fullName: 'Nguyễn An', phone: '0900000000' });
    expect(supabaseService.createUserClient).toHaveBeenCalledWith('token-a');
    expect(client.from).toHaveBeenCalledWith('users');
    expect(query.select).toHaveBeenCalledWith('full_name, user_profiles(phone)');
    expect(query.eq).toHaveBeenCalledWith('id', 'user-a');
  });

  // Hỗ trợ dạng mảng 1 phần tử nếu PostgREST trả embed dưới dạng array và trường hợp chưa có hàng user_profiles.
  it('xử lý user_profiles null (chưa có hàng mở rộng) và dạng mảng', async () => {
    query.maybeSingle.mockResolvedValueOnce({
      data: {
        full_name: 'Nguyễn An',
        user_profiles: null,
      },
      error: null,
    });

    await expect(
      repository.findOwnedProfile('user-a', 'token-a'),
    ).resolves.toEqual({ fullName: 'Nguyễn An', phone: null });

    query.maybeSingle.mockResolvedValueOnce({
      data: {
        full_name: null,
        user_profiles: [{ phone: '0911222333' }],
      },
      error: null,
    });

    await expect(
      repository.findOwnedProfile('user-a', 'token-a'),
    ).resolves.toEqual({ fullName: null, phone: '0911222333' });
  });

  // SELECT không tìm thấy hàng users trả null để service vẫn phục vụ GET Auto-fill an toàn.
  it('trả null khi users row chưa tồn tại', async () => {
    query.maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(
      repository.findOwnedProfile('user-a', 'token-a'),
    ).resolves.toBeNull();
  });

  // Lỗi schema hoặc RLS khi đọc không bị nuốt thành null để tránh che giấu sự cố database.
  it('ném lỗi khi truy vấn đọc Profile gặp lỗi RLS hoặc thiếu bảng', async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: '42P01', message: 'relation public.user_profiles does not exist' },
    });

    await expect(
      repository.findOwnedProfile('user-a', 'token-a'),
    ).rejects.toThrow('Supabase không đọc được Profile.');
  });

  // PATCH chỉ cập nhật fullName qua RPC nguyên tử, không tự gọi hai lệnh HTTP UPDATE tách rời.
  it('gọi RPC update_own_profile khi chỉ cập nhật fullName', async () => {
    client.rpc.mockResolvedValue({
      data: [{ full_name: 'Nguyễn An', phone: '0900000000' }],
      error: null,
    });

    await expect(
      repository.updateOwnedProfile('user-a', 'token-a', {
        fullName: 'Nguyễn An',
      }),
    ).resolves.toEqual({ fullName: 'Nguyễn An', phone: '0900000000' });
    expect(supabaseService.createUserClient).toHaveBeenCalledWith('token-a');
    expect(client.rpc).toHaveBeenCalledWith('update_own_profile', {
      p_update_full_name: true,
      p_full_name: 'Nguyễn An',
      p_update_phone: false,
      p_phone: null,
    });
    expect(client.from).not.toHaveBeenCalled();
  });

  // PATCH đồng thời fullName và phone chỉ gửi một lời gọi RPC để transaction PostgreSQL bảo đảm nguyên tử.
  it('cập nhật đồng thời fullName và phone trong một RPC duy nhất', async () => {
    client.rpc.mockResolvedValue({
      data: [{ full_name: 'Võ Minh Khoa', phone: '0988777666' }],
      error: null,
    });

    await expect(
      repository.updateOwnedProfile('user-a', 'token-a', {
        fullName: 'Võ Minh Khoa',
        phone: '0988777666',
      }),
    ).resolves.toEqual({ fullName: 'Võ Minh Khoa', phone: '0988777666' });
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc).toHaveBeenCalledWith('update_own_profile', {
      p_update_full_name: true,
      p_full_name: 'Võ Minh Khoa',
      p_update_phone: true,
      p_phone: '0988777666',
    });
  });

  // PATCH chỉ phone (ví dụ tạo lazy row user_profiles lần đầu) gửi đúng cờ cho RPC.
  it('chỉ cập nhật phone qua RPC khi fullName không nằm trong PATCH', async () => {
    client.rpc.mockResolvedValue({
      data: { full_name: 'Tên cũ', phone: '0900000000' },
      error: null,
    });

    await expect(
      repository.updateOwnedProfile('user-a', 'token-a', {
        phone: '0900000000',
      }),
    ).resolves.toEqual({ fullName: 'Tên cũ', phone: '0900000000' });
    expect(client.rpc).toHaveBeenCalledWith('update_own_profile', {
      p_update_full_name: false,
      p_full_name: null,
      p_update_phone: true,
      p_phone: '0900000000',
    });
  });

  // Lỗi ở một bảng trong transaction RPC (ví dụ RLS từ chối user_profiles) bị ném ra mà không lộ SQL.
  it('ẩn lỗi RLS/rollback khi RPC cập nhật hai bảng thất bại', async () => {
    client.rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'new row violates row-level security policy for table user_profiles' },
    });

    await expect(
      repository.updateOwnedProfile('user-a', 'token-a', {
        fullName: 'Nguyễn An',
        phone: '0900000000',
      }),
    ).rejects.toThrow('Supabase không cập nhật được Profile.');
  });

  // RPC trả mảng rỗng khi thiếu hàng public.users để service trả 404 thay vì tự INSERT user row.
  it('trả null khi RPC không tìm thấy hàng users của tài khoản', async () => {
    client.rpc.mockResolvedValue({ data: [], error: null });

    await expect(
      repository.updateOwnedProfile('user-a', 'token-a', { phone: '0900000000' }),
    ).resolves.toBeNull();
  });
});
