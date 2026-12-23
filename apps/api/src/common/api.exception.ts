import { HttpException, HttpStatus } from '@nestjs/common';
import type { AuthErrorCode } from '@vaultx/validation';

const STATUS: Record<AuthErrorCode, HttpStatus> = {
  invalid_credentials: HttpStatus.UNAUTHORIZED,
  second_factor_required: HttpStatus.UNAUTHORIZED,
  invalid_code: HttpStatus.UNAUTHORIZED,
  not_signed_in: HttpStatus.UNAUTHORIZED,
  link_invalid: HttpStatus.BAD_REQUEST,
  recovery_expired: HttpStatus.BAD_REQUEST,
  account_exists: HttpStatus.CONFLICT,
  outdated: HttpStatus.CONFLICT,
  vault_full: HttpStatus.CONFLICT,
  vault_closed: HttpStatus.SERVICE_UNAVAILABLE,
  breach_check_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  registration_unavailable: HttpStatus.SERVICE_UNAVAILABLE,
  storage_full: HttpStatus.CONFLICT,
  file_too_large: HttpStatus.PAYLOAD_TOO_LARGE,
  share_unavailable: HttpStatus.NOT_FOUND,
  share_password_wrong: HttpStatus.FORBIDDEN,
  contact_unavailable: HttpStatus.NOT_FOUND,
  too_many_attempts: HttpStatus.TOO_MANY_REQUESTS,
};

/** An error whose code the client may see. The codes are a fixed list and carry no input. */
export class ApiException extends HttpException {
  constructor(
    readonly code: AuthErrorCode,
    readonly retryAfterSeconds?: number,
  ) {
    super(code, STATUS[code]);
  }
}
