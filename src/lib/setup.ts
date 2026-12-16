/** Vercel'in yayın ortamı. Gizli olmayan ayarlar burada kendiliğinden açılır; 0 yazılırsa kapanır. */
export const onVercel = () => process.env.VERCEL_ENV === 'production';
/** Yayına alınmış ama veritabanı henüz bağlanmamış kurulum. */
export const setupMissing = () => process.env.NODE_ENV === 'production' && process.env.GP_DEMO !== '1' && !process.env.DATABASE_URL && !process.env.POSTGRES_URL;
