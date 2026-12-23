import { NgModule } from '@angular/core';
import { ShoutDirective } from './shout.directive';

@NgModule({
  imports: [ShoutDirective],
  exports: [ShoutDirective],
})
export class ShoutModule {}
