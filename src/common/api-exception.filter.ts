import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';

interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown[];
}

// Chuẩn hóa lỗi HTTP để consumer nhận mã ổn định mà không thấy stack hoặc dữ liệu nội bộ.
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  // Chỉ trả phần lỗi đã được xác định; lỗi ngoài dự kiến không lộ nội dung exception.
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    const body = this.createErrorBody(exception, status);

    response.status(status).json(body);
  }

  // Giữ code/details đã tạo ở boundary và thay thông báo lỗi ngoài dự kiến bằng câu chung.
  private createErrorBody(exception: unknown, status: number): ApiErrorBody {
    if (!(exception instanceof HttpException)) {
      return {
        code: 'INTERNAL_ERROR',
        message: 'Đã xảy ra lỗi máy chủ.',
      };
    }

    const source = exception.getResponse();
    const sourceObject =
      typeof source === 'object' && source !== null
        ? (source as Record<string, unknown>)
        : {};
    const defaultMessages: Record<number, string> = {
      400: 'Dữ liệu gửi lên không hợp lệ.',
      401: 'Yêu cầu đăng nhập hợp lệ.',
      404: 'Không tìm thấy tài nguyên.',
      409: 'Dữ liệu xung đột với phiên bản hiện tại.',
      503: 'Dịch vụ hiện chưa khả dụng.',
    };
    const details = Array.isArray(sourceObject.details)
      ? sourceObject.details
      : undefined;

    return {
      code:
        typeof sourceObject.code === 'string'
          ? sourceObject.code
          : this.getDefaultCode(status),
      message:
        typeof sourceObject.message === 'string'
          ? sourceObject.message
          : defaultMessages[status] ?? 'Yêu cầu không thể hoàn tất.',
      ...(details ? { details } : {}),
    };
  }

  // Ánh xạ status phổ biến sang mã ổn định khi exception chưa khai báo code riêng.
  private getDefaultCode(status: number): string {
    const codes: Record<number, string> = {
      400: 'VALIDATION_ERROR',
      401: 'UNAUTHENTICATED',
      404: 'RESOURCE_NOT_FOUND',
      409: 'CONFLICT',
      503: 'SERVICE_UNAVAILABLE',
    };

    return codes[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR');
  }
}
