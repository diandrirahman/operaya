import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { getRequestMetadata } from "../../shared/request-context";
import type { AuthenticatedPrincipal } from "../../shared/request-context";
import { CurrentUser } from "../../shared/security/current-user.decorator";
import { Public } from "../../shared/security/public.decorator";
import { AuthService } from "./auth.service";
import { LoginDto } from "./dto/login.dto";
import { OnboardTenantDto } from "./dto/onboard-tenant.dto";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { MfaCodeDto, MfaVerifyDto } from "./dto/mfa-code.dto";

const REFRESH_COOKIE = "operaya_refresh";
const TRUSTED_DEVICE_COOKIE = "operaya_trusted_device";
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

type SessionResult = {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  expiresIn: number;
  user: { id: string; email: string; fullName: string };
  tenant: { id: string; slug: string; name: string };
  membershipId: string;
  permissions: string[];
  mfaVerified: boolean;
  trustedDeviceToken?: string;
};

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService
  ) {}

  @Public()
  @Post("onboard")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: "Create a tenant and its owner account" })
  async onboard(
    @Body() dto: OnboardTenantDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = await this.authService.onboard(dto, getRequestMetadata(request));
    this.setRefreshCookie(response, result.refreshToken);
    return this.withoutRefreshToken(result);
  }

  @Public()
  @Post("login")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = await this.authService.login(
      dto,
      getRequestMetadata(request),
      request.cookies?.[TRUSTED_DEVICE_COOKIE] as string | undefined
    );
    if ("mfaRequired" in result) {
      if (request.cookies?.[TRUSTED_DEVICE_COOKIE]) {
        this.clearTrustedDeviceCookie(response);
      }
      return result;
    }
    this.setRefreshCookie(response, result.refreshToken);
    return this.withoutRefreshToken(result);
  }

  @Public()
  @Post("mfa/verify")
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async verifyMfa(
    @Body() dto: MfaVerifyDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = await this.authService.verifyMfa(
      dto.challengeToken,
      dto.code,
      getRequestMetadata(request),
      dto.trustDevice
    );
    this.setRefreshCookie(response, result.refreshToken);
    if (
      "trustedDeviceToken" in result &&
      typeof result.trustedDeviceToken === "string"
    ) {
      this.setTrustedDeviceCookie(response, result.trustedDeviceToken);
    }
    return this.withoutRefreshToken(result);
  }

  @Public()
  @Post("forgot-password")
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.forgotPassword(dto.email);
    return {
      message: "Jika email terdaftar, tautan reset telah dikirim."
    };
  }

  @Public()
  @Post("reset-password")
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() request: Request
  ) {
    return this.authService.resetPassword(
      dto.token,
      dto.password,
      getRequestMetadata(request)
    );
  }

  @Get("security")
  securityStatus(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.securityStatus(principal);
  }

  @Post("mfa/setup")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  setupMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() request: Request
  ) {
    return this.authService.setupMfa(principal, getRequestMetadata(request));
  }

  @Post("mfa/confirm")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  confirmMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: MfaCodeDto,
    @Req() request: Request
  ) {
    return this.authService.confirmMfa(
      principal,
      dto.code,
      getRequestMetadata(request)
    );
  }

  @Post("mfa/disable")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  disableMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: MfaCodeDto,
    @Req() request: Request
  ) {
    return this.authService.disableMfa(
      principal,
      dto.code,
      getRequestMetadata(request)
    );
  }

  @Post("mfa/recovery-codes")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  regenerateRecoveryCodes(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: MfaCodeDto,
    @Req() request: Request
  ) {
    return this.authService.regenerateRecoveryCodes(
      principal,
      dto.code,
      getRequestMetadata(request)
    );
  }

  @Post("trusted-devices/revoke")
  @HttpCode(200)
  async revokeTrustedDevices(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = await this.authService.revokeTrustedDevices(
      principal,
      getRequestMetadata(request)
    );
    this.clearTrustedDeviceCookie(response);
    return result;
  }

  @Public()
  @Post("refresh")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    const result = await this.authService.refresh(
      request.cookies?.[REFRESH_COOKIE] as string | undefined,
      getRequestMetadata(request)
    );
    this.setRefreshCookie(response, result.refreshToken);
    return this.withoutRefreshToken(result);
  }

  @Public()
  @Post("logout")
  @HttpCode(204)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ) {
    await this.authService.logout(
      request.cookies?.[REFRESH_COOKIE] as string | undefined,
      getRequestMetadata(request)
    );
    response.clearCookie(REFRESH_COOKIE, { path: "/api/auth" });
  }

  private setRefreshCookie(response: Response, token: string) {
    response.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      secure: this.config.get("NODE_ENV") === "production",
      sameSite: "lax",
      path: "/api/auth",
      maxAge: THIRTY_DAYS_MS
    });
  }

  private setTrustedDeviceCookie(response: Response, token: string) {
    response.cookie(TRUSTED_DEVICE_COOKIE, token, {
      httpOnly: true,
      secure: this.config.get("NODE_ENV") === "production",
      sameSite: "strict",
      path: "/api/auth",
      maxAge: THIRTY_DAYS_MS
    });
  }

  private clearTrustedDeviceCookie(response: Response) {
    response.clearCookie(TRUSTED_DEVICE_COOKIE, { path: "/api/auth" });
  }

  private withoutRefreshToken(result: SessionResult) {
    return {
      accessToken: result.accessToken,
      expiresIn: result.expiresIn,
      user: result.user,
      tenant: result.tenant,
      membershipId: result.membershipId,
      permissions: result.permissions,
      mfaVerified: result.mfaVerified
    };
  }
}
