import Page, { getPageMetadata } from '@/components/pages/home';
export const metadata = getPageMetadata();
export const revalidate = 86400;
export default function EnglishPage() { return <Page />; }
