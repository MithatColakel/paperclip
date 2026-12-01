import { useEffect, useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  BUSINESS_CREATABLE_SOURCE_SERVICES,
  BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY,
  BUSINESS_SOURCE_SERVICES,
  businessSourceNeedsAppId,
  businessSourceNeedsProjectNames,
  isBusinessSourceAppId,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { businessFinanceApi } from "../../../api/business-finance";
import { projectsApi } from "../../../api/projects";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ConnectionGuideDisclosure } from "./ConnectionGuide";
import { ProjectNamesField, ReplacedKeyField } from "./DigitaloceanSourceParts";
import { ErrorNote } from "./FinanceBits";
import { FinanceRadioGroup } from "./FinanceRadioGroup";
import { appIdFieldTexts, parseProjectNames, replacedKeyOptions } from "./admob-digitalocean-model";
import { financeErrorCode, financeErrorText } from "./finance-errors";

export type CreatableSourceService = (typeof BUSINESS_CREATABLE_SOURCE_SERVICES)[number];

/**
 * Fork (finance): "Kaynak ekle" (doc §6.2.4, §11.1). One source per service and product (each with its own key,
 * plan §8.9 rule 4): the products that already have this service are listed but cannot be chosen. On success the
 * connection flow of the new source opens. A typed name the server's cleaning leaves empty (422 `source_name_invalid`,
 * decision 8 of round 6) is said under the name field, which is marked invalid until it changes. Fork (finance) AppsFlyer
 * (doc §8.9): an AppsFlyer source also takes the app id as AppsFlyer names it (`id` and the App Store number), checked
 * here with the server's pattern and never changed afterwards; another live source of the same app (409
 * `source_app_taken`) is said under that field. Fork (finance, owner request 2026-11-30): under the choice, "Nasıl
 * bağlanır?" shows the chosen service's connection guide (doc §7.7), readable before anything is added. Fork (finance)
 * AdMob/DigitalOcean (doc §8.10, §8.11): an AdMob source takes its AdMob app id (`ca-app-pub-…~…`) the same way; a
 * DigitalOcean source is the company's one (its product optional, "Ortak" by default), books the DigitalOcean projects
 * typed one per line and replaces a manual `servers:` recurring invoice (`servers:digitalocean` by default, or none).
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
  const appIdId = useId();
  const appIdHelpId = useId();
  const appIdErrorId = useId();
  const [service, setService] = useState<CreatableSourceService>(initialService ?? "adapty");
  const [projectId, setProjectId] = useState("");
  const [name, setName] = useState("");
  const [appId, setAppId] = useState("");
  const [projectNames, setProjectNames] = useState("");
  const [replacedKey, setReplacedKey] = useState<string | null>(BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY);

  useEffect(() => {
    if (!open) return;
    setService(initialService ?? "adapty");
    setProjectId("");
    setName("");
    setAppId("");
    setProjectNames("");
    setReplacedKey(BUSINESS_DIGITALOCEAN_DEFAULT_REPLACED_KEY);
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
  // Fork (finance) AdMob/DigitalOcean: a company-wide service (DigitalOcean) has one live source whatever its product.
  const companyWide = !BUSINESS_SOURCE_SERVICES[service].perProduct;
  const taken = useMemo(
    () =>
      companyWide
        ? new Set<string | null>()
        : new Set(sources.filter((source) => source.service === service && source.projectId).map((source) => source.projectId)),
    [companyWide, service, sources],
  );
  const companySource = companyWide ? sources.find((source) => source.service === service) ?? null : null;
  const selectedProduct = products.find((product) => product.id === projectId) ?? null;
  const productTaken = selectedProduct ? taken.has(selectedProduct.id) : false;

  const needsAppId = businessSourceNeedsAppId(service);
  const appIdTexts = appIdFieldTexts(service);
  const typedAppId = appId.trim();
  const appIdValid = !needsAppId || isBusinessSourceAppId(service, typedAppId);
  const needsProjects = businessSourceNeedsProjectNames(service);
  const parsedProjects = parseProjectNames(projectNames);
  const replaceOptions = useMemo(() => replacedKeyOptions(sources), [sources]);

  const create = useMutation({
    mutationFn: () =>
      businessFinanceApi.createSource(companyId, {
        service,
        ...(projectId ? { projectId } : {}),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(needsAppId ? { appId: typedAppId } : {}),
        ...(needsProjects && parsedProjects.ok ? { projectNames: parsedProjects.names, replacesRecurringKey: replacedKey } : {}),
      }),
    onSuccess: async (source) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.all(companyId) });
      onCreated(source);
    },
  });

  const serviceName = BUSINESS_SOURCE_SERVICES[service].tr;
  const productChosen = companyWide ? !companySource : Boolean(selectedProduct) && !productTaken;
  const canSubmit = productChosen && appIdValid && (!needsProjects || parsedProjects.ok) && !create.isPending;
  // The typed name itself was refused: told at the field, not at the foot of the form.
  const nameInvalid = create.isError && financeErrorCode(create.error) === "source_name_invalid";
  // AppsFlyer, AdMob: a typed id of the wrong form is said at once; one another source already reads is said after the server.
  const appIdTaken = create.isError && financeErrorCode(create.error) === "source_app_taken";
  const appIdMalformed = needsAppId && typedAppId !== "" && !appIdValid;
  // DigitalOcean: the company's source exists already (seen in the list, or refused by the server meanwhile).
  const companySourceRefused = companyWide && create.isError && financeErrorCode(create.error) === "source_exists";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) create.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false} className="flex max-h-(--sz-85vh) flex-col gap-5 overflow-y-auto sm:max-w-xl">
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
                // An app id is of its service's form (AppsFlyer `id…`, AdMob `ca-app-pub-…`): another service starts empty.
                if (value !== service) setAppId("");
                create.reset();
              }}
              options={BUSINESS_CREATABLE_SOURCE_SERVICES.map((key) => ({
                value: key,
                label: t(`finance.add.${key}.title`),
                description: t(`finance.add.${key}.text`),
              }))}
            />
            <ConnectionGuideDisclosure service={service} />
          </div>

          {companySource ? (
            <p role="status" data-finance-add-exists="" className="text-sm text-foreground">
              {t("financeDigitalocean.add.exists")}
            </p>
          ) : null}

          <div className="flex flex-col gap-2">
            <label htmlFor={productId} className="text-sm font-medium text-foreground">
              {t("finance.add.product")}
              {companyWide ? <span className="font-normal text-muted-foreground"> {t("financeDigitalocean.add.productOptional")}</span> : null}
            </label>
            {projectsQuery.isError ? <ErrorNote>{t("finance.add.projectsError")}</ErrorNote> : null}
            {!companyWide && projectsQuery.isError ? null : !companyWide && projectsQuery.isSuccess && products.length === 0 ? (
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
                <option value="">{t(companyWide ? "financeDigitalocean.add.productShared" : "finance.add.productNone")}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id} disabled={taken.has(product.id)}>
                    {taken.has(product.id) ? t("finance.add.productTaken", { name: product.name }) : product.name}
                  </option>
                ))}
              </select>
            )}
            {companyWide ? <span className="text-xs leading-relaxed text-muted-foreground">{t("financeDigitalocean.add.productHelp")}</span> : null}
          </div>

          {needsAppId ? (
            <div className="flex flex-col gap-2" data-finance-app-id={service}>
              <label htmlFor={appIdId} className="text-sm font-medium text-foreground">
                {t(appIdTexts.label)}
              </label>
              <Input
                id={appIdId}
                value={appId}
                maxLength={appIdTexts.maxLength}
                autoComplete="off"
                spellCheck={false}
                placeholder={t(appIdTexts.placeholder)}
                aria-invalid={appIdMalformed || appIdTaken || undefined}
                aria-describedby={appIdMalformed || appIdTaken ? `${appIdHelpId} ${appIdErrorId}` : appIdHelpId}
                onChange={(event) => {
                  setAppId(event.target.value);
                  if (appIdTaken) create.reset();
                }}
              />
              <span id={appIdHelpId} className="text-xs leading-relaxed text-muted-foreground">
                {t(appIdTexts.help)}
              </span>
              {appIdMalformed ? <ErrorNote id={appIdErrorId}>{t(appIdTexts.invalid)}</ErrorNote> : null}
              {appIdTaken ? (
                <ErrorNote id={appIdErrorId}>{appIdTexts.taken ? t(appIdTexts.taken) : financeErrorText(create.error, t)}</ErrorNote>
              ) : null}
            </div>
          ) : null}

          {needsProjects ? (
            <>
              <ProjectNamesField
                value={projectNames}
                onChange={(value) => {
                  setProjectNames(value);
                  if (create.isError) create.reset();
                }}
              />
              <ReplacedKeyField value={replacedKey} onChange={setReplacedKey} options={replaceOptions} />
            </>
          ) : null}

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
                product: selectedProduct?.name ?? t(companyWide ? "financeDigitalocean.add.sharedName" : "finance.add.product"),
              })}
            />
            {nameInvalid ? <ErrorNote id={nameErrorId}>{financeErrorText(create.error, t)}</ErrorNote> : null}
          </div>

          {companySourceRefused ? (
            <ErrorNote>{t("financeDigitalocean.add.exists")}</ErrorNote>
          ) : create.isError && !nameInvalid && !appIdTaken ? (
            <ErrorNote>{financeErrorText(create.error, t)}</ErrorNote>
          ) : null}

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
