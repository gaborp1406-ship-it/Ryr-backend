import { IsInt, IsPositive } from 'class-validator';

export class CambiarProyectoPrincipalDto {
  @IsInt() @IsPositive()
  id_lead: number;

  @IsInt() @IsPositive()
  id_proyecto: number;

  @IsInt() @IsPositive()
  usuario_modificacion: number;
}