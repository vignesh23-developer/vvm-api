import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RazorpayService } from '../../shared/services/payment/razorpay.service';
import { UserSubscriptionService } from './services/user-subscription.service';

/**
 * Server-to-server confirmation from Razorpay. Authenticated by the signature
 * over the raw body, so there is no JWT guard here.
 */
@ApiExcludeController()
@SkipThrottle({ short: true, medium: true, default: true })
@Controller('payments/razorpay')
export class RazorpayWebhookController {
  constructor(
    private readonly razorpay: RazorpayService,
    private readonly subscriptions: UserSubscriptionService
  ) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  async handle(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature?: string
  ) {
    if (!req.rawBody) throw new BadRequestException('Missing body');
    await this.razorpay.verifyWebhookSignature(
      req.rawBody.toString('utf8'),
      signature ?? ''
    );

    const event = req.body as any;
    const payment = event?.payload?.payment?.entity;
    if (
      ['payment.captured', 'order.paid'].includes(event?.event) &&
      payment?.order_id &&
      payment?.id
    ) {
      // The payload only says where to look; the state is read from Razorpay.
      await this.subscriptions.settleFromWebhook(payment.order_id, payment.id);
    }
    return { received: true };
  }
}
