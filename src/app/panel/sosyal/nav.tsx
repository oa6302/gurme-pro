import Link from 'next/link';
import { Empty, PageHead, Tabs } from '@/components/ui';
export const SNav = ({ a }: { a: string }) => <Tabs active={`/panel/sosyal${a}`} items={[['/panel/sosyal', 'İçerik ve takvim'], ['/panel/sosyal/sonuclar', 'Ziyaret ve satış'], ['/panel/sosyal/hesaplar', 'Hesaplarım']]} />;
export const SLocked = () => <><PageHead title="Sosyal medya" /><div className="panel"><Empty title="İçerik merkezi Profesyonel pakette" text="Ürün ve kampanya ekranlarındaki “Paylaş” düğmesi her pakette çalışır. Taslak, takvim, onay ve hesap bağlama bu bölümdedir."><Link className="btn" href="/panel/abonelik">Paketleri incele</Link></Empty></div></>;
