import {
  BadRequestException,
  INestApplication,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ApiExceptionFilter } from './api-exception.filter';

// Chỉ trả đường dẫn và mã ràng buộc, tuyệt đối không đưa giá trị người dùng vào lỗi.
function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): Array<{ field: string; constraints: string[] }> {
  return errors.flatMap((error) => {
    const field = parentPath ? `${parentPath}.${error.property}` : error.property;
    const constraints = Object.keys(error.constraints ?? {});
    const current = constraints.length > 0 ? [{ field, constraints }] : [];
    return [...current, ...flattenValidationErrors(error.children ?? [], field)];
  });
}

// Dùng cùng validation và error response khi chạy thật lẫn trong kiểm thử HTTP.
export function configureHttp(app: INestApplication): void {
  // Mở giới hạn JSON body lên 256 KiB để nhận đủ CvDocumentV1 tối đa 200.000 bytes kèm metadata lưu CV.
  const expressLikeApp = app as INestApplication & {
    useBodyParser?: (
      type: 'json',
      options: { limit: string },
    ) => INestApplication;
  };
  expressLikeApp.useBodyParser?.('json', { limit: '256kb' });

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      transformOptions: { enableImplicitConversion: false },
      exceptionFactory: (errors: ValidationError[]) =>
        new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu gửi lên không hợp lệ.',
          details: flattenValidationErrors(errors),
        }),
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
}
