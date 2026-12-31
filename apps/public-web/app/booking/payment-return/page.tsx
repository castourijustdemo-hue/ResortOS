import PaymentReturn from "./payment-return";

type PageProps = {
  searchParams: Promise<{ payment?: string }>;
};

export default async function PaymentReturnPage({ searchParams }: PageProps) {
  const { payment } = await searchParams;
  return <PaymentReturn paymentId={payment ?? ""} />;
}
