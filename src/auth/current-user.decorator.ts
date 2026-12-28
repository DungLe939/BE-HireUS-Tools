import {
  createParamDecorator,
  type ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  AuthSource,
  AuthenticatedRequest,
  AuthenticatedRlsUser,
  AuthenticatedUser,
} from './auth.types';

export type {
  AuthSource,
  AuthenticatedRequest,
  AuthenticatedRlsUser,
  AuthenticatedUser,
};

// Lấy identity đã được guard xác minh (ưu tiên currentUser, tương thích ngược request.user của Job Matching).
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const identity = request.currentUser ?? request.user;
    if (!identity) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Request chưa có identity đã xác minh.',
      });
    }

    return identity;
  },
);
