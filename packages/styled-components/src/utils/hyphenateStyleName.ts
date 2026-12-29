export default function hyphenateStyleName(string: string): string {
  return string.startsWith('--')
    ? string
    : string.replace(/[A-Z]/g, '-$&').toLowerCase().replace(/^ms-/, '-ms-');
}
