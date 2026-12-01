import { Type, Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsArray,
  ArrayUnique,
} from 'class-validator';

export class LeadsSemanalRyrQueryDto {
  @IsDateString()
  fecha_inicio: string;

  @IsDateString()
  fecha_fin: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_asesor?: number;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;

    const parsed = typeof value === 'string' ? JSON.parse(value) : value;

    return Array.isArray(parsed) ? parsed.map(Number) : parsed;
  })
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  ids_proyecto?: number[];
}