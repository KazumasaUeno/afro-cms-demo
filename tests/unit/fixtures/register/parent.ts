// register.mjs の回帰用。ドットを含む名前（x.generated）を拡張子なしで import できること
import { VALUE } from './child.generated';
export const FROM_PARENT: string = VALUE;
