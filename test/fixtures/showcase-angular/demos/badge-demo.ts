import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { BadgeComponent } from '../src/badge.component';
import { ShoutModule } from '../src/shout.module';

@Component({
  imports: [CommonModule, BadgeComponent, ShoutModule],
  template: `<host-badge hostShout [text]="'linked' | uppercase" />`,
})
export default class BadgeDemo {}

export const ignored = 'named exports are ignored';
