import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/client.js';
import { PrismaService } from '../infrastructure/prisma.service.js';

/** After AuthGuard. Asks the database each time, so a withdrawn role has an effect at once. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!auth) throw new ForbiddenException();
    const count = await this.prisma.user.count({
      // A password alone is not enough for the addresses of all users.
      where: { id: auth.userId, role: 'ADMIN', twoFactor: { enabledAt: { not: null } } },
    });
    if (count !== 1) throw new ForbiddenException();
    return true;
  }
}
