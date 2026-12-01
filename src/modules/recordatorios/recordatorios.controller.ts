import { RecordatoriosService } from './recordatorios.service';
 import { Controller, Delete, Get, Param, ParseIntPipe, Patch } from '@nestjs/common';

@Controller('recordatorios')
export class RecordatoriosController {
  constructor(private readonly service: RecordatoriosService) {}

  @Get(':idAsesor')
  listar(@Param('idAsesor', ParseIntPipe) idAsesor: number) {
    return this.service.listar(idAsesor);
  }

  @Patch(':id/leido')
  marcarLeido(@Param('id', ParseIntPipe) id: number) {
    return this.service.marcarLeido(id);
  }

  @Patch('asesor/:idAsesor/leer-todos')
  marcarTodosLeidos(@Param('idAsesor', ParseIntPipe) idAsesor: number) {
    return this.service.marcarTodosLeidos(idAsesor);
  }

 
@Delete(':id')
eliminar(@Param('id', ParseIntPipe) id: number) {
  return this.service.eliminar(id);
}

@Delete('asesor/:idAsesor/leidos')
eliminarLeidos(@Param('idAsesor', ParseIntPipe) idAsesor: number) {
  return this.service.eliminarLeidos(idAsesor);
}
}