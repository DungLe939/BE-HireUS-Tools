// Tập hợp export các DTO đầu vào cho toàn bộ endpoint của phân hệ Job Matching & Skill Gap.
export {
  CreateAnalysisDto,
  PERSISTENCE_MODES,
  type PersistenceMode,
} from './create-analysis.dto';
export { ListAnalysesQueryDto } from './list-analyses-query.dto';
export {
  GenerateSkillGapDto,
  SkillGapConfirmationDto,
} from './generate-skill-gap.dto';
