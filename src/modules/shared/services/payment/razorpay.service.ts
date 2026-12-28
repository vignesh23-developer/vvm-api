import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Razorpay from 'razorpay';
import { validatePaymentVerification } from 'razorpay/dist/utils/razorpay-utils';
import { validateWebhookSignature } from 'razorpay/dist/utils/razorpay-utils';

@Injectable()
export class RazorpayService {
  private razorpay!: Razorpay;
  private razorpayKey: string;
  private razorpaySecret: string;
  private razorpayWebhookSecret: string;

  constructor(private readonly configService: ConfigService) {
    this.razorpayKey = this.configService.get<string>('RAZORPAY_KEY_ID') || '';
    this.razorpaySecret =
      this.configService.get<string>('RAZORPAY_KEY_SECRET') || '';
    this.razorpayWebhookSecret =
      this.configService.get<string>('RAZORPAY_WEBHOOK_SECRET') || '';

    if (this.razorpayKey && this.razorpaySecret) {
      this.razorpay = new Razorpay({
        key_id: this.razorpayKey,
        key_secret: this.razorpaySecret
      });
    } else {
      console.warn('Razorpay credentials not found. Payment service disabled.');
    }
  }

  async createOrder(
    amount: number,
    currency: string = 'INR',
    receipt: string,
    notes: any
  ) {
    if (!this.razorpay) {
      throw new Error('Razorpay not initialized. Check credentials.');
    }
    
    // Razorpay order payload
    const orderPayload: any = {
      amount,
      currency,
      receipt,
      notes
    };
    
    // Add discount/credit information to notes for visibility in Razorpay dashboard
    if (notes?.discount || notes?.creditFromOldPlan) {
      orderPayload.notes = {
        ...notes,
        discount_info: notes.discount || notes.creditFromOldPlan,
        description: notes.creditFromOldPlan 
          ? `Includes ₹${notes.creditFromOldPlan} credit from previous plan`
          : undefined
      };
    }
    
    return await this.razorpay.orders.create(orderPayload);
  }

  async verifySignature(
    order_id: string,
    payment_id: string,
    signature: string
  ) {
    // An empty key would make signatures computable by anyone
    if (!this.razorpaySecret) {
      throw new ServiceUnavailableException('Payments are not configured');
    }
    if (!order_id || !payment_id || !signature) return false;
    return validatePaymentVerification(
      { order_id, payment_id },
      signature,
      this.razorpaySecret
    );
  }

  async verifyWebhookSignature(rawBody: string, receivedSignature: string) {
    if (!this.razorpayWebhookSecret) {
      throw new ServiceUnavailableException('Webhook is not configured');
    }
    if (!receivedSignature) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    const expected = validateWebhookSignature(
      rawBody,
      receivedSignature,
      this.razorpayWebhookSecret
    );

    if (!expected) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    return true;
  }

  async getPaymentById(paymentId: string) {
    this.assertReady();
    return await this.razorpay.payments.fetch(paymentId);
  }

  private assertReady() {
    if (!this.razorpay) {
      throw new ServiceUnavailableException('Payments are not configured');
    }
  }

  async getOrderById(orderId: string) {
    this.assertReady();
    return await this.razorpay.orders.fetch(orderId);
  }

  async refundPayment(paymentId: string, amount?: number) {
    return await this.razorpay.payments.refund(paymentId, {
      amount: amount ? amount * 100 : undefined // omit for full refund
    });
  }
}
