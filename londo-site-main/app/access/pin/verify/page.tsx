import { StaffPinPage } from "../staff-pin-page";

export default function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <StaffPinPage setup={false} searchParams={searchParams} />;
}
