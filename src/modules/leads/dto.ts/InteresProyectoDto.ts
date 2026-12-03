import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsOptional, Max, Min, ValidateNested } from 'class-validator';

class InteresProyectoDto {
  @IsInt() id_proyecto: number;
  @IsInt() @Min(1) @Max(5) grado_interes: number;
}

export class GuardarInteresProyectosDto {
  @IsInt() id_lead: number;

  @IsArray() @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InteresProyectoDto)
  intereses: InteresProyectoDto[];

  @IsOptional() @IsInt() id_proyecto_principal?: number;

  @IsInt() usuario_modificacion: number;
}