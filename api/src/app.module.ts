import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Auth, AuthGuard } from './auth/auth';
import { Boards } from './boards/boards';
import { Chat } from './chat/chat';
import { Membership } from './common/membership';
import { config } from './config';
import {
  AuthController,
  BoardController,
  ChatController,
  FileController,
  OpsController,
  WorkspaceController,
} from './controllers';
import { Db } from './db/db';
import { Files } from './files/files';
import { Bus } from './realtime/bus';
import { Gateway } from './realtime/gateway';
import { Presence } from './realtime/presence';
import { Search } from './search/search';

@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret })],
  controllers: [
    AuthController,
    WorkspaceController,
    ChatController,
    BoardController,
    FileController,
    OpsController,
  ],
  providers: [
    Db,
    Auth,
    AuthGuard,
    Membership,
    Bus,
    Presence,
    Chat,
    Boards,
    Files,
    Search,
    Gateway,
  ],
})
export class AppModule {}
