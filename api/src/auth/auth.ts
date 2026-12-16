import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { Db } from '../db/db';

export type User = { id: string; email: string; name: string };

@Injectable()
export class Auth {
  constructor(
    private db: Db,
    private jwt: JwtService,
  ) {}

  async register(email: string, name: string, password: string) {
    const hash = await argon2.hash(password, { type: argon2.argon2id });
    try {
      const u = await this.db.one<User>(
        'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, name',
        [email.toLowerCase(), name, hash],
      );
      return { user: u, token: this.sign(u!) };
    } catch (e: any) {
      if (e.code === '23505')
        throw new ConflictException('email already registered');
      throw e;
    }
  }

  async login(email: string, password: string) {
    const u = await this.db.one<User & { password_hash: string }>(
      'SELECT id, email, name, password_hash FROM users WHERE email = $1',
      [email.toLowerCase()],
    );
    // Same work and same answer whether the email exists or not.
    const ok = u
      ? await argon2.verify(u.password_hash, password)
      : (await argon2.hash(password), false);
    if (!u || !ok) throw new UnauthorizedException('wrong email or password');
    return {
      user: { id: u.id, email: u.email, name: u.name },
      token: this.sign(u),
    };
  }

  sign(u: User) {
    return this.jwt.sign(
      { sub: u.id, email: u.email, name: u.name },
      { expiresIn: '12h' },
    );
  }

  verify(token: string): User {
    try {
      const p = this.jwt.verify(token);
      return { id: p.sub, email: p.email, name: p.name };
    } catch {
      throw new UnauthorizedException('invalid or expired token');
    }
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private auth: Auth) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const h: string = req.headers.authorization ?? '';
    if (!h.startsWith('Bearer '))
      throw new UnauthorizedException('missing bearer token');
    req.user = this.auth.verify(h.slice(7));
    return true;
  }
}

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): User =>
    ctx.switchToHttp().getRequest().user,
);
