
import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { TrabajadorModule } from './modules/trabajador/trabajador.module';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsuarioModule } from './modules/usuario/usuario.module';
import { AuthModule } from './modules/auth/auth.module';
import { OpcionesModule } from './modules/opciones/opciones.module';
import { ProyectosModule } from './modules/proyectos/proyectos.module';
import { AsesoresModule } from './modules/asesores/asesores.module';
import { LeadsModule } from './modules/leads/leads.module';
import { AsteriskModule } from './modules/asterisk/asterisk.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { WhatsappModule } from './modules/whatsapp/whatsapp.module';
import { LuneModule } from './modules/lune/lune.module';
import { BotModule } from './modules/chatbot/bot.module';
import { AnalistadatosModule } from './modules/analistadatos/analistadatos.module';
import { CampaniaMasivaModule } from './modules/campaniamasiva/campaniamasiva.module';
import { RecordatoriosModule } from './modules/recordatorios/recordatorios.module';
import { ScheduleModule } from '@nestjs/schedule';

@Module({
  imports: [
     ScheduleModule.forRoot(),  
    ConfigModule.forRoot({
      isGlobal: true,
    }),

    // CONEXIÓN PRINCIPAL: RYR
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: parseInt(process.env.DB_PORT ?? '5432', 10),
      database: process.env.DB_DATABASE,
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      ssl:
        process.env.DB_SSLMODE === 'require'
          ? { rejectUnauthorized: false }
          : false,
      autoLoadEntities: true,
      synchronize: false,
    }),

    // SEGUNDA CONEXIÓN: NEON
    TypeOrmModule.forRoot({
      name: 'secundaria',
      type: 'postgres',
      host: process.env.DB2_HOST,
      port: parseInt(process.env.DB2_PORT ?? '5432', 10),
      database: process.env.DB2_DATABASE,
      username: process.env.DB2_USERNAME,
      password: process.env.DB2_PASSWORD,
      ssl:
        process.env.DB2_SSLMODE === 'require'
          ? { rejectUnauthorized: false }
          : false,
      autoLoadEntities: false,
      synchronize: false,
    }),

    TrabajadorModule,
    UsuarioModule,
    AuthModule,
    ProyectosModule,
    AsesoresModule,
    LeadsModule,
    AsteriskModule,
    OpcionesModule,
    DashboardModule,
    WhatsappModule,
    LuneModule,
    BotModule,
    AnalistadatosModule,
    CampaniaMasivaModule,
    RecordatoriosModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
