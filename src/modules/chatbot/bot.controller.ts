import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    Headers,
    HttpCode,
    NotFoundException,
    Param,
    ParseIntPipe,
    Post,
    Query,
} from '@nestjs/common';
import { BotService } from './bot.service';
import { BotWaService } from './botwaservice';

@Controller('bot')
export class BotController {
    constructor(
        private readonly botService: BotService,
        private readonly botWa: BotWaService,
    ) { }

    /** Si defines BOT_API_KEY en el .env, hay que enviarla en el header x-bot-key */
    private validarLlave(llave?: string) {
        const esperada = process.env.BOT_API_KEY;
        if (esperada && llave !== esperada) throw new ForbiddenException('Llave inválida');
    }


    private validarFecha(valor: string | undefined, campo: string): string | undefined {
        if (!valor) return undefined;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(valor) || Number.isNaN(Date.parse(valor))) {
            throw new BadRequestException(`"${campo}" debe tener el formato YYYY-MM-DD`);
        }
        return valor;
    }
    private rango(desde?: string, hasta?: string) {
        const d = this.validarFecha(desde, 'desde');
        const h = this.validarFecha(hasta, 'hasta');
        if (d && h && d > h) throw new BadRequestException('"desde" no puede ser mayor que "hasta"');
        return { desde: d, hasta: h };
    }
    /**
     * Igual que validarLlave, pero OBLIGA a tener BOT_API_KEY: estos endpoints tocan el CRM y
     * muestran datos personales, así que no pueden quedar abiertos si olvidas definirla.
     */
    private validarLlaveEstricta(llave?: string) {
        const esperada = process.env.BOT_API_KEY;
        if (!esperada) throw new ForbiddenException('Define BOT_API_KEY en el .env para usar este endpoint');
        if (llave !== esperada) throw new ForbiddenException('Llave inválida');
    }

    /**
     * Llega un mensaje del lead y devuelve la secuencia de mensajes que el bot le enviaría.
     * `proyecto` es opcional: el proyecto del anuncio por el que llegó el lead.
     */
    @Post('mensaje')
    @HttpCode(200)
    mensaje(
        @Body() body: { telefono: string; texto: string; proyecto?: string },
        @Headers('x-bot-key') llave?: string,
    ) {
        this.validarLlave(llave);
        return this.botService.procesarMensaje(body?.telefono, body?.texto, body?.proyecto);
    }

    /** Ver en qué paso va una conversación */
    @Get('sesion/:telefono')
    verSesion(@Param('telefono') telefono: string, @Headers('x-bot-key') llave?: string) {
        this.validarLlave(llave);
        return this.botService.verSesion(telefono);
    }

    /** Borra la sesión de un teléfono para volver a probar desde cero */
    @Post('reiniciar')
    @HttpCode(200)
    reiniciar(@Body() body: { telefono: string }, @Headers('x-bot-key') llave?: string) {
        this.validarLlave(llave);
        return this.botService.reiniciar(body?.telefono);
    }

    // ───────────────────────── reservaciones (leads de la noche) ─────────────────────────

    @Get('reservaciones')
    listarReservaciones(
        @Query('estado') estado = 'PENDIENTE',
        @Query('limite') limite = '100',
        @Query('desde') desde?: string,
        @Query('hasta') hasta?: string,
    ) {
        const r = this.rango(desde, hasta);
        return this.botWa.listarReservaciones(estado, Number(limite), r.desde, r.hasta);
    }

    @Post('reservaciones/derivar')
    @HttpCode(200)
    derivarReservaciones(@Body() body: { ids?: number[]; limite?: number }) {
        return this.botWa.derivarReservaciones({ ids: body?.ids, limite: body?.limite });
    }

    @Post('reservaciones/:id/reabrir')
    @HttpCode(200)
    async reabrirReservacion(@Param('id', ParseIntPipe) id: number) {
        if (!(await this.botWa.reabrirReservacion(id))) {
            throw new BadRequestException('La reservación no existe o no está en REVISAR / ERROR');
        }
        return { reabierta: true, id };
    }

    @Get('reclamos')
    listarReclamos(
        @Query('estado') estado = 'PENDIENTE',
        @Query('limite') limite = '100',
        @Query('desde') desde?: string,
        @Query('hasta') hasta?: string,
    ) {
        const r = this.rango(desde, hasta);
        return this.botWa.listarReclamos(estado, Number(limite), r.desde, r.hasta);
    }

    @Post('reclamos/:id/atender')
    @HttpCode(200)
    async atenderReclamo(@Param('id', ParseIntPipe) id: number) {
        const r = await this.botWa.marcarReclamoAtendido(id);
        if (!r.ok) {
            if (r.motivo === 'NO_EXISTE') throw new NotFoundException('El reclamo no existe');
            throw new BadRequestException('El reclamo ya estaba atendido');
        }
        return r;
    }
}