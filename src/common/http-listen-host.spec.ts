import { resolveHttpListenHost } from './http-listen-host';

// Bypass SeekerBot không được mở máy chủ Backend trên mọi giao diện mạng.
describe('resolveHttpListenHost', () => {
  // Bind local chỉ khi cả development và cờ bypass được bật rõ ràng.
  it('chọn localhost khi bật SeekerBot dev bypass', () => {
    expect(resolveHttpListenHost('development', true)).toBe('localhost');
  });

  // Production và môi trường chưa xác định giữ hành vi listen hiện có.
  it('không đổi bind host khi môi trường không phải development', () => {
    expect(resolveHttpListenHost('production', true)).toBeUndefined();
    expect(resolveHttpListenHost(undefined, true)).toBeUndefined();
  });

  // Development không bật bypass không cần giới hạn listener theo cờ AI.
  it('không đổi bind host khi bypass bị tắt', () => {
    expect(resolveHttpListenHost('development', false)).toBeUndefined();
  });
});
