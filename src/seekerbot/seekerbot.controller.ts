import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CreateSeekerBotGeneralAdviceDto,
  CreateSeekerBotSuggestionDto,
} from './seekerbot.dto';
import { SeekerBotAccessGuard } from './seekerbot.auth.guard';
import { SeekerBotRateLimitGuard } from './seekerbot-rate-limit.guard';
import { SeekerBotService } from './seekerbot.service';
import type { SeekerBotSuggestionResponse } from './seekerbot.types';

// Controller giữ ranh giới HTTP; cả hai operation đều dùng cùng guard và rate limit.
@Controller('/api/v1/seekerbot')
@UseGuards(SeekerBotAccessGuard, SeekerBotRateLimitGuard)
export class SeekerBotController {
  // Giữ validation tại biên HTTP và việc gọi provider trong service.
  constructor(private readonly seekerBotService: SeekerBotService) {}

  // Trả gợi ý tạm thời; operation này không sửa CvDocument hoặc ghi database.
  @Post('suggestions')
  @HttpCode(HttpStatus.OK)
  async createSuggestion(
    @Body() dto: CreateSeekerBotSuggestionDto,
  ): Promise<SeekerBotSuggestionResponse> {
    return this.seekerBotService.createSuggestion(dto);
  }

  // Trả lời tư vấn toàn CV không gắn target và không tạo nội dung thay thế cho field.
  @Post('advice')
  @HttpCode(HttpStatus.OK)
  async createGeneralAdvice(
    @Body() dto: CreateSeekerBotGeneralAdviceDto,
  ): Promise<SeekerBotSuggestionResponse> {
    return this.seekerBotService.createGeneralAdvice(dto);
  }
}
