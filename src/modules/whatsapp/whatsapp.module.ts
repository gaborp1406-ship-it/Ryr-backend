import { Module, forwardRef } from '@nestjs/common';
import { WhatsappService } from './whatsapp.service';
import { WhatsappController } from './whatsapp.controller';
import { BotModule } from '../chatbot/bot.module';
import { CampaniaMasivaModule } from '../campaniamasiva/campaniamasiva.module';
import { SupabaseProvider } from '../leads/supabase.provider';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';

@Module({
    imports: [
        forwardRef(() => BotModule),
        CampaniaMasivaModule,
        NotificacionesModule
    ],
    controllers: [WhatsappController],
    providers: [
        WhatsappService,
        SupabaseProvider
    ],
    exports: [
        WhatsappService,
    ],
})
export class WhatsappModule {}