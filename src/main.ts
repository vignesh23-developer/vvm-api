import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { swaggerEnabled } from './common/security/http-security';
import { configureApp } from './configure-app';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true // Razorpay signs the exact bytes of a webhook
  });
  configureApp(app);

  if (swaggerEnabled()) {
    setupSwagger(app);
  }

  await app.listen(process.env.PORT ?? 3000);
}

function setupSwagger(app: NestExpressApplication) {
  const config = new DocumentBuilder()
    .setTitle('Vaazhga Valamudan API')
    .setDescription('Vaazhga Valamudan Management System API Documentation')
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'JWT access token'
      },
      'JWT-auth'
    )
    .addApiKey(
      {
        type: 'apiKey',
        name: 'x-public-token',
        in: 'header',
        description: 'Public token for public endpoints'
      },
      'Public-token'
    )
    .setContact(
      'Vaazhga Valamudan',
      'https://VaazhgaValamudan.com/',
      'admin@vaazhgavalamudan.com'
    )
    .setLicense('MIT', 'https://opensource.org/licenses/MIT')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  app.getHttpAdapter().get('/swagger-json', (_req: any, res: any) => {
    res.json(document);
  });
}

bootstrap();
