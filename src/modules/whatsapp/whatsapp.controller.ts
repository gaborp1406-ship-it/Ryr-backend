// whatsapp.controller.ts
import {
    BadRequestException,
    Body,
    Controller,
    ForbiddenException,
    Get,
    Headers,
    HttpCode,
    Logger,
    Param,
    ParseIntPipe,
    Post,
    Query,
    Req,
    Res,
    StreamableFile,
    UploadedFile,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { RawBodyRequest } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { WhatsappService } from './whatsapp.service';
import type { ArchivoSubido } from './whatsapp.service';
import { BotWaService } from '../chatbot/botwaservice';
import { CampaniaMasivaService } from '../campaniamasiva/campaniamasiva.service';

@Controller('whatsapp')
export class WhatsappController {
    private readonly logger = new Logger(WhatsappController.name);

    constructor(
        private readonly whatsappService: WhatsappService,
        private readonly botWa: BotWaService,
        private readonly campanias: CampaniaMasivaService,
    ) { }

    /**
     * Id del trabajador logueado. El front lo manda en la cabecera `x-id-trabajador`
     * (authStore.idEmploye). Cuando tu JWT lleve el id del trabajador, cámbialo aquí
     * por req.user.<campo> y deja de confiar en la cabecera.
     */
    private trabajador(idTrabajador?: string): number {
        const id = Number(idTrabajador);
        if (!Number.isInteger(id) || id <= 0) {
            throw new BadRequestException('Falta el trabajador (cabecera x-id-trabajador)');
        }
        return id;
    }

    // ───────────── WEBHOOK (público: NO le pongas guard de autenticación) ─────────────

    /** Meta llama a este endpoint una sola vez al configurar el webhook */
    @Get('webhook')
    verificarWebhook(
        @Query('hub.mode') mode: string,
        @Query('hub.verify_token') token: string,
        @Query('hub.challenge') challenge: string,
    ) {
        if (mode === 'subscribe' && token === process.env.WA_VERIFY_TOKEN) {
            return challenge;
        }
        throw new ForbiddenException('Token de verificación inválido');
    }

    /** Aquí llegan los mensajes entrantes y los estados (enviado/entregado/leído) */
    @Post('webhook')
    @HttpCode(200)
    recibirWebhook(
        @Req() req: RawBodyRequest<Request>,
        @Headers('x-hub-signature-256') firma: string,
        @Body() body: any,
    ) {
        this.validarFirma(req.rawBody, firma);

        // Respondemos rápido a Meta y procesamos en segundo plano

        // 1) Número del bot (R&R)
        this.botWa.procesarWebhook(body).catch((e) =>
            this.logger.error(`Error en webhook bot: ${e.message}`, e.stack),
        );

        // 2) Números de los asesores (ignora el número del bot)
        this.whatsappService.procesarWebhook(body).catch((e) =>
            this.logger.error(`Error en webhook: ${e.message}`, e.stack),
        );

        // 3) Número de campañas masivas
        this.campanias.procesarWebhook(body).catch((e) =>
            this.logger.error(`Error en webhook campañas: ${e.message}`, e.stack),
        );

        return 'EVENT_RECEIVED';
    }

    /** Verifica que el request venga de Meta: vale la firma de CUALQUIERA de las apps configuradas */
    private validarFirma(rawBody: Buffer | undefined, firma?: string) {
        const secretos = [
            process.env.WA_APP_SECRET,          // app de asesores
            process.env.META_APP_SECRET,        // R & R BOTS
            process.env.WA_APP_SECRET_IMPULSA,  // app nueva de Impulsa
        ]
            .map((s) => (s ?? '').trim())
            .filter(Boolean);

        if (!secretos.length) return; // sin secretos configurados no valida (solo desarrollo)
        if (!rawBody || !firma) throw new ForbiddenException('Firma ausente');

        const recibida = Buffer.from(firma);
        const valida = secretos.some((secret) => {
            const esperada = Buffer.from(
                'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'),
            );
            return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
        });

        if (!valida) throw new ForbiddenException('Firma inválida');
    }

    // ───────────── CHAT DENTRO DEL LEAD (protégelos con tu guard/JWT) ─────────────
    // El front manda el id del lead y la cabecera x-id-trabajador.
    // Cada trabajador ve y envía SOLO por su propio número.

    /** Conversación del cliente del lead por el número del trabajador + si la ventana de 24h está abierta */
    @Get('leads/:idLead/mensajes')
    obtenerConversacion(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @Query('limite') limite?: string,
    ) {
        return this.whatsappService.obtenerConversacion(
            idLead, this.trabajador(idTrabajador), limite ? Number(limite) : 200,
        );
    }

    /** El asesor escribe desde el CRM (sale por SU número) */
    @Post('leads/:idLead/mensajes')
    enviarTexto(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @Body('texto') texto: string,
        @Req() req: any,
    ) {
        const usuario = req.user?.id; // <- ajusta a cómo guardas el usuario en tu JWT
        return this.whatsappService.enviarTexto(idLead, this.trabajador(idTrabajador), texto, usuario);
    }

    /**
     * Plantillas aprobadas del WABA del trabajador logueado (sin los saludos).
     * ?refrescar=1 ignora la caché.
     */
    @Get('leads/:idLead/plantillas')
    listarPlantillas(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @Query('refrescar') refrescar?: string,
    ) {
        return this.whatsappService.listarPlantillas(
            idLead, this.trabajador(idTrabajador), refrescar === '1' || refrescar === 'true',
        );
    }

    /**
     * Plantilla elegida del listado.
     * `parametros` es opcional: si no viene, el backend lo autocompleta (nombre del cliente / asesor).
     */
    @Post('leads/:idLead/plantilla')
    enviarPlantilla(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @Body() dto: { nombre: string; idioma?: string; parametros?: string[] },
        @Req() req: any,
    ) {
        if (!dto?.nombre) throw new BadRequestException('Falta el nombre de la plantilla');
        const usuario = req.user?.id;
        return this.whatsappService.enviarPlantilla(
            idLead, this.trabajador(idTrabajador), dto.nombre, dto.idioma ?? 'es', dto.parametros ?? [], usuario,
        );
    }

    /** Saludo general con un clic: elige "días" o "tardes" según la hora de Lima */
    @Post('leads/:idLead/saludo')
    enviarSaludo(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @Req() req: any,
    ) {
        const usuario = req.user?.id;
        return this.whatsappService.enviarSaludo(idLead, this.trabajador(idTrabajador), usuario);
    }

    /** Envía una imagen, video o documento en medio del chat (multipart: campo "archivo" + "caption" opcional) */
    @Post('leads/:idLead/archivo')
    @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 25 * 1024 * 1024 } }))
    enviarArchivo(
        @Param('idLead', ParseIntPipe) idLead: number,
        @Headers('x-id-trabajador') idTrabajador: string,
        @UploadedFile() archivo: ArchivoSubido,
        @Body('caption') caption: string,
        @Req() req: any,
    ) {
        if (!archivo) throw new BadRequestException('Adjunta un archivo en el campo "archivo"');

        // multer decodifica los nombres como latin1: se corrigen tildes y ñ
        const nombre = /[^\u0000-\u00ff]/.test(archivo.originalname)
            ? archivo.originalname
            : Buffer.from(archivo.originalname, 'latin1').toString('utf8');

        const usuario = req.user?.id;
        return this.whatsappService.enviarArchivo(
            idLead, this.trabajador(idTrabajador), { ...archivo, originalname: nombre }, caption, usuario,
        );
    }

    /** Devuelve el archivo de un mensaje para mostrarlo o descargarlo en el chat */
    @Get('mensajes/:idMensaje/archivo')
    async descargarArchivo(
        @Param('idMensaje', ParseIntPipe) idMensaje: number,
        @Res({ passthrough: true }) res: Response,
    ) {
        const { stream, mime, nombre } = await this.whatsappService.obtenerArchivo(idMensaje);
        res.set({
            'Content-Type': mime,
            'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
        });
        return new StreamableFile(stream);
    }

    @Get('leads/:idLead/no-leidos')
    async noLeidos(@Param('idLead') idLead: string, @Headers('x-id-trabajador') idTrab: string) {
        return { no_leidos: await this.whatsappService.contarNoLeidos(+idLead, +idTrab) };
    }

    @Post('leads/:idLead/leido')
    async leido(@Param('idLead') idLead: string, @Headers('x-id-trabajador') idTrab: string) {
        await this.whatsappService.marcarLeido(+idLead, +idTrab);
        return { ok: true };
    }
}