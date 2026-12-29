import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app/app.controller';
import { AppService } from './app/services/app.service';
import { AppDataSource } from './config/typeorm.config';
import { AuthModule, UsersModule, SharedModule } from './modules';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ResponseTransformInterceptor } from './common';
import { ConfigModule } from '@nestjs/config';
import { redactUrl } from './common/security/redact-url';
import { LoggerModule } from 'nestjs-pino';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RequestIdInterceptor } from './common/interceptors/request-id.interceptor';
import { THROTTLERS } from './common/security/throttle';
import { envValidationSchema } from './config/env.validation';
import { randomUUID } from 'crypto';
import * as path from 'path';
import { MasterModule } from './modules/master/master.module';
import { PropertyModule } from './modules/property/property.module';
import { SubscriptionModule } from './modules/subscription';
import { AdsModule } from './modules/ads/ads.module';
import { UserInteractionsModule } from './modules/user-interactions/user-interactions.module';
import { SearchModule } from './modules/search';
import { PaymentModule } from './modules/payment/payment.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { KycModule } from './modules/kyc';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { HomeModule } from './modules/home';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { NotificationModule } from './modules/notification/notification.module';
import { NewsletterModule } from './modules/newsletter/newsletter.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: path.resolve(
        process.cwd(),
        process.env.NODE_ENV === 'qa'
          ? '.env.qa'
          : process.env.NODE_ENV === 'production'
            ? '.env.production'
            : '.env.development'
      ),
      validationSchema: envValidationSchema
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        autoLogging: false,
        level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
        transport:
          process.env.NODE_ENV === 'development'
            ? {
                target: 'pino-pretty',
                options: { singleLine: true, translateTime: 'SYS:standard' }
              }
            : undefined,
        genReqId: (req) =>
          (req.headers['x-request-id'] as string) || randomUUID(),
        serializers: {
          // Query strings can carry OAuth codes and tokens
          req: (req) => ({
            ...req,
            url: redactUrl(req.url),
            query: undefined,
            params: undefined
          })
        },
        redact: {
          paths: [
            'req.headers["x-public-token"]',
            'res.headers.location',
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
            'req.body.password',
            'req.body.token'
          ],
          remove: true
        }
      }
    }),
    ThrottlerModule.forRoot(THROTTLERS),
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        ...AppDataSource.options,
        autoLoadEntities: true
      })
    }),
    SharedModule,
    HomeModule,
    DashboardModule,
    AuthModule,
    UsersModule,
    MasterModule,
    PropertyModule,
    PaymentModule,
    SubscriptionModule,
    AdsModule,
    UserInteractionsModule,
    SearchModule,
    KycModule,
    ReviewsModule,
    NotificationModule,
    NewsletterModule
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestIdInterceptor
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseTransformInterceptor
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter
    }
  ]
})
export class AppModule {}
