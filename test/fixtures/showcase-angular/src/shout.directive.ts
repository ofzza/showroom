import { Directive } from '@angular/core';

@Directive({
  selector: '[hostShout]',
  host: { class: 'shouted' },
})
export class ShoutDirective {}
