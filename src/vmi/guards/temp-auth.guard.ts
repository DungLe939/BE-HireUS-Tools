import { isVmiProduction } from '../vmi-security';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface VmiAuthenticatedRequest extends Request {
  userId?: string;
}

@Injectable()
export class TempAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<VmiAuthenticatedRequest>();

    // Chặn cả khi guard tạm được gọi trực tiếp ngoài luồng chọn chế độ.
    if (isVmiProduction()) throw new UnauthorizedException();
    let userId = 'vmi-mock-user';
    if (process.env.NODE_ENV === 'test') {
      const mockUserId = request.headers['x-mock-user-id'];
      if (typeof mockUserId === 'string' && mockUserId.trim()) {
        userId = mockUserId.trim();
      }
    }

    request.userId = userId;
    return true;
  }
}
