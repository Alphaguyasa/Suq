'use client';

import { ImportProducts } from '@/components/products/ImportProducts';
import { ButtonLink } from '@/components/ui/Button';
import { useOwnerApproval } from '@/components/ui/OwnerApproval';
import { useT } from '@/lib/i18n';

/**
 * The setup import, for a till that is already selling. It only adds: a row
 * whose barcode is here already is skipped, never used to change a price or a
 * count. It asks for the owner because one file can put hundreds of products
 * and their opening stock on the till.
 */
export default function ImportProductsPage() {
  const t = useT();
  const owner = useOwnerApproval('import-owner-pin');

  return (
    <div className="flex max-w-lg flex-col gap-5">
      <h1 className="ethiopic text-2xl font-semibold">{t.products.import}</h1>
      <p className="ethiopic text-sm text-muted">{t.products.importHint}</p>
      <p className="text-xs text-muted">{t.setup.importFormat}</p>

      {owner.field}

      {/* Until it is known whether the owner must agree, nothing can be chosen. */}
      {owner.needed === undefined ? null : (
        <ImportProducts id="import-file" approve={owner.approve} />
      )}

      <ButtonLink href="/products">
        <span className="ethiopic">{t.products.title}</span>
      </ButtonLink>
    </div>
  );
}
