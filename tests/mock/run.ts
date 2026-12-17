import { kurulus } from './kurulus';
console.log('taklit ödeme kuruluşu', await kurulus().start(Number(process.argv[2] ?? 3199)));
