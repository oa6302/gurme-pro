import { Tabs } from '@/components/ui';
export const KNav = ({ a }: { a: string }) => <Tabs active={`/panel/kurye${a}`} items={[['/panel/kurye', 'Dağıtım'], ['/panel/kurye/kuryeler', 'Kuryeler'], ['/panel/kurye/rapor', 'Performans']]} />;
