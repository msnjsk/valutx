import { Module } from '@nestjs/common';
import { BreachesController } from './breaches.controller.js';
import { BreachesService } from './breaches.service.js';
import { RangeSource } from './range-source.js';

@Module({ controllers: [BreachesController], providers: [BreachesService, RangeSource] })
export class BreachesModule {}
