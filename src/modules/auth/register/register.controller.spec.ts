import { Test, TestingModule } from '@nestjs/testing';
import { RegisterController } from './register.controller';
import { beforeEach, describe, expect, it } from '@jest/globals';

describe('RegisterController', () => {
  let controller: RegisterController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RegisterController],
    })
      .useMocker(() => ({}))
      .compile();

    controller = module.get<RegisterController>(RegisterController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
