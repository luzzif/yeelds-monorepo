import { InfoBanner } from "@yeelds/ui";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Sidebar } from "./sidebar";

import styles from "./styles.module.css";

interface LayoutProps {
    children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
    const t = useTranslations("layout");

    return (
        <div className={styles.root}>
            <Sidebar />
            <div className={styles.mainWrapper}>
                <InfoBanner text={t("mockDataBanner")} />
                <main className={styles.main}>
                    <div className={styles.mainScroll}>{children}</div>
                </main>
            </div>
        </div>
    );
}
