/** Yayına alınmış ama veritabanı henüz bağlanmamış kurulum. */
export const setupMissing = () => process.env.NODE_ENV === 'production' && process.env.GP_DEMO !== '1' && !process.env.DATABASE_URL && !process.env.POSTGRES_URL;
