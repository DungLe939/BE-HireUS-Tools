import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthenticatedRequest } from './auth.types';

// Lấy identity đã được guard xác minh để controller không tự đọc body/query làm chủ sở hữu.
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.currentUser) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Request chưa có identity đã xác minh.',
      });
    }

    return request.currentUser;
  },
);
