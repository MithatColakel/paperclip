import { useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  BUSINESS_CREATABLE_SOURCE_SERVICES,
  BUSINESS_SOURCE_SERVICES,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { projectsApi } from "../../../api/projects";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { FinanceRadioGroup } from "./FinanceRadioGroup";
import { financeErrorCode, financeErrorText } from "./finance-errors";

export type CreatableSourceService = (typeof BUSINESS_CREATABLE_SOURCE_SERVICES)[number];

/**
 * Fork (finance): "Kaynak ekle" (doc §6.2.4, §11.1). One source per service and product (each with its own key,
 * plan §8.9 rule 4): the products that already have this service are listed but cannot be chosen. On success the
 * connection flow of the new source opens. A typed name the server's cleaning leaves empty (422 `source_name_invalid`,
 * decision 8 of round 6) is said under the name field, which is marked invalid until it changes.
 */
export function AddSourceDialog({
  open,
  onOpenChange,
  companyId,
  sources,
  initialService,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  sources: readonly BusinessSourceView[];
  initialService: CreatableSourceService | null;
  onCreated: (source: BusinessSourceView) => void;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const serviceLabelId = useId();
  const productId = useId();
  const nameId = useId();
  const nameErrorId = useId();
  const [service, setService] = useState<CreatableSourceService>(initialService ?? "adapty");
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");

  useEffect(() => {
    if (!open) return;
    setService(initialService ?? "adapty");
    setProjectId("");
    setName("");
  }, [initialService, open]);

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: open && Boolean(companyId),
  });
  const products = useMemo(
    () => (projectsQuery.data ?? []).filter((project) => !project.archivedAt && !project.personalOwnerUserId),
    [projectsQuery.data],
  );
  const taken = useMemo(
    () => new Set(sources.filter((source) => source.service === service && source.projectId).map((source) => source.projectId)),
    [service, sources],
  );
  const selectedProduct = products.find((product) => product.id === projectId) ?? null;
  const productTaken = selectedProduct ? taken.has(selectedProduct.id) : false;

  const create = useMutation({
    mutationFn: () =>
      businessFinanceApi.createSource(companyId, {
        service,
        projectId,
        ...(name.trim() ? { name: name.trim() } : {}),
      }),
    onSuccess: async (source) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onCreated(source);
    },
  });

  const serviceName = BUSINESS_SOURCE_SERVICES[service].tr;
  const canSubmit = Boolean(selectedProduct) && !productTaken && !create.isPending;
  // The typed name itself was refused: told at the field, not at the foot of the form.
  const nameInvalid = create.isError && financeErrorCode(create.error) === "source_name_invalid";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) create.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="flex flex-col gap-5 sm:max-w-xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5">
            <DialogTitle>{t("finance.add.title")}</DialogTitle>
            <DialogDescription>{t("finance.add.text")}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t("finance.common.close")}>
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit) create.mutate();
          }}
        >
          <div className="flex flex-col gap-2">
            <span id={serviceLabelId} className="text-sm font-medium text-foreground">
              {t("finance.add.service")}
            </span>
            <FinanceRadioGroup<CreatableSourceService>
              labelledBy={serviceLabelId}
              value={service}
              onChange={(value) => {
                setService(value);
                create.reset();
              }}
              options={BUSINESS_CREATABLE_SOURCE_SERVICES.map((key) => ({
                value: key,
                label: t(`finance.add.${key}.title`),
                description: t(`finance.add.${key}.text`),
              }))}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={productId} className="text-sm font-medium text-foreground">
              {t("finance.add.product")}
            </label>
            {projectsQuery.isError ? (
              <ErrorNote>{t("finance.add.projectsError")}</ErrorNote>
            ) : projectsQuery.isSuccess && products.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("finance.add.noProducts")}</p>
            ) : (
              <select
                id={productId}
                value={projectId}
                onChange={(event) => {
                  setProjectId(event.target.value);
                  create.reset();
                }}
                className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              >
                <option value="">{t("finance.add.productNone")}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id} disabled={taken.has(product.id)}>
                    {taken.has(product.id) ? t("finance.add.productTaken", { name: product.name }) : product.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor={nameId} className="text-sm font-medium text-foreground">
              {t("finance.add.name")} <span className="font-normal text-muted-foreground">{t("finance.add.nameOptional")}</span>
            </label>
            <Input
              id={nameId}
              value={name}
              maxLength={80}
              aria-invalid={nameInvalid || undefined}
              aria-describedby={nameInvalid ? nameErrorId : undefined}
              onChange={(event) => {
                setName(event.target.value);
                if (nameInvalid) create.reset();
              }}
              placeholder={t("finance.add.namePlaceholder", {
                service: serviceName,
                product: selectedProduct?.name ?? t("finance.add.product"),
              })}
            />
            {nameInvalid ? <ErrorNote id={nameErrorId}>{financeErrorText(create.error, t)}</ErrorNote> : null}
          </div>

          {create.isError && !nameInvalid ? <ErrorNote>{financeErrorText(create.error, t)}</ErrorNote> : null}

          <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                {t("finance.add.cancel")}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!canSubmit}>
              {create.isPending ? t("finance.add.submitting") : t("finance.add.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
