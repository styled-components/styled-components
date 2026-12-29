export default function generateAlphabeticName(code: number): string {
  let name = '';
  let x = Math.abs(code);
  let prev = -1;

  while (true) {
    const r = x % 52;
    name =
      String.fromCharCode(r + (r > 25 ? 39 : 97)) +
      (r % 26 === 0 && prev % 26 === 3 ? '-' : '') +
      name;
    prev = r;
    if (x <= 52) return name;
    x = (x / 52) | 0;
  }
}
