import {
  ConflictException,
  Injectable,
  UnauthorizedException
} from '@nestjs/common';
import { RazorpayService } from '../../../shared/services/payment/razorpay.service';

export interface SettledPayment {
  order: any;
  payment: any;
}

/**
 * Thin wrapper to keep payment logic in one place.
 * - createOrder: create order with notes metadata
 * - verifyPayment: verify signature and settlement, return order and payment
 * - extractMetadataFromOrder: canonicalize order.notes -> a typed object
 */
@Injectable()
export class RazorpayBillingService {
  // Auto-capture can finish a moment after the checkout reports success
  private readonly settleAttempts = 4;
  private readonly settleDelayMs = 1000;

  constructor(private readonly razorpayService: RazorpayService) {}

  async createOrder(amount: number, currency: string, receipt: string, notes: Record<string, any>) {
    // you already have a createOrder in razorpayService; use it and standardize response
    const order = await this.razorpayService.createOrder(amount, currency, receipt, notes);
    return order;
  }

  /**
   * Checks the checkout signature, then confirms with Razorpay that the order
   * is fully paid. Throws UnauthorizedException on an invalid signature.
   */
  async verifyPayment(dto: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }): Promise<SettledPayment> {
    const isValid = await this.razorpayService.verifySignature(
      dto.razorpay_order_id,
      dto.razorpay_payment_id,
      dto.razorpay_signature
    );
    if (isValid !== true) {
      throw new UnauthorizedException('Invalid payment signature');
    }
    return this.fetchSettled(dto.razorpay_order_id, dto.razorpay_payment_id);
  }

  /** Reads the order and payment from Razorpay; never trusts the client. */
  async fetchSettled(
    orderId: string,
    paymentId: string
  ): Promise<SettledPayment> {
    for (let attempt = 1; ; attempt++) {
      const [order, payment]: any[] = await Promise.all([
        this.razorpayService.getOrderById(orderId),
        this.razorpayService.getPaymentById(paymentId)
      ]);
      if (order?.id !== orderId || payment?.order_id !== orderId) {
        throw new UnauthorizedException('Payment does not match the order');
      }
      if (
        order.status === 'paid' &&
        payment.status === 'captured' &&
        Number(order.amount) > 0 &&
        Number(order.amount_paid) >= Number(order.amount)
      ) {
        return { order, payment };
      }
      if (payment.status !== 'authorized' && payment.status !== 'captured') {
        throw new ConflictException('Payment was not completed');
      }
      if (attempt >= this.settleAttempts) {
        throw new ConflictException(
          'Payment is still being processed. Please try again shortly.'
        );
      }
      await new Promise((r) => setTimeout(r, this.settleDelayMs));
    }
  }

  /**
   * Make sure the metadata you expect is present and typed.
   * Example notes expected: { actionType: 'upgrade_prorated', userId: '...', oldPlanId: '...', newPlanId: '...' }
   */
  extractMetadataFromOrder(order: any) {
    const notes = order?.notes || {};
    // canonicalize numeric IDs to numbers
    const meta: any = { ...notes };
    if (meta.plan_id) meta.plan_id = Number(meta.plan_id);
    if (meta.newPlanId) meta.newPlanId = Number(meta.newPlanId);
    if (meta.oldPlanId) meta.oldPlanId = Number(meta.oldPlanId);
    // userId might be string
    return meta;
  }
}
