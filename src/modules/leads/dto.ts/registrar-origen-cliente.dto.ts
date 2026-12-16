// dto/registrar-origen-cliente.dto.ts
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RegistrarOrigenClienteDto {
  @IsString()
  @IsNotEmpty({ message: 'La respuesta es obligatoria' })
  @MaxLength(255)
  respuesta: string;
}