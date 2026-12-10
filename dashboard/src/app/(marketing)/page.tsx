import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { CommandMetricsSwitcher } from "@/components/landing/CommandMetricsSwitcher";
import { FaqAccordion } from "@/components/landing/FaqAccordion";
import { LandingNav } from "@/components/landing/LandingNav";
import { ScheduleFlowDiagram } from "@/components/landing/ScheduleFlowDiagram";
import { SessionRedirect } from "@/components/landing/SessionRedirect";
import { TelegramActionRow } from "@/components/landing/TelegramActionRow";
import { WorkflowDeck } from "@/components/ui/WorkflowDeck";
import { TELEGRAM_BOT_URL } from "@/lib/telegram";

export default function LandingPage() {
  return (
    <>
      <SessionRedirect />
      <LandingNav />
      <main id="main">
        {/* Banner Hero — Dealt collage layout */}
        <section className="hero hero--collage" aria-labelledby="hero-heading">
          <div className="container hero__grid">
            <div className="hero__copy">
              <h1 id="hero-heading">Foto makananmu. Kalorinya kami catat.</h1>
              <p className="lead hero__lead">
                Kirim foto makanan atau tulis menunya di Telegram, cek perkiraan kalorinya, lalu balas ya untuk menyimpan.
              </p>
              <TelegramActionRow />
              <p className="hero__proof">
                Perkiraan nutrisi oleh Gemini, foto tidak disimpan, dan bisa terhubung dengan Google Health, Whoop, atau Garmin.
              </p>
            </div>

            <div
              className="hero__art"
              role="img"
              aria-label="Pratinjau jendela BlancHealth menampilkan catatan makan harian dan kartu konfirmasi Telegram"
            >
              <div className="ly-piece ly-piece--main d-win" aria-hidden="true">
                <div className="d-win__bar">
                  <span className="d-win__dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  <span>BlancHealth · Catatan Hari Ini</span>
                </div>
                <div className="d-win__body">
                  <div className="d-side">
                    <span className="is-on">Hari ini</span>
                    <span>Mingguan</span>
                    <span>Hidrasi</span>
                    <span>Wearable</span>
                    <span className="d-side__label">Target</span>
                    <span>2.000 kkal</span>
                    <span>100 g protein</span>
                  </div>
                  <div className="d-main">
                    <div className="d-main__head">
                      <strong>Asupan Terkonfirmasi</strong>
                      <span className="d-btn num">1.480 / 2.000 kkal</span>
                    </div>
                    <div className="d-tabs">
                      <span className="is-on">Semua 4</span>
                      <span>Terkonfirmasi 3</span>
                      <span>Tertunda 1</span>
                    </div>
                    <div className="d-rows">
                      <div className="d-row">
                        <span className="d-thumb d-thumb--1" />
                        <div>
                          <b>Telur mata sapi &amp; roti panggang</b>
                          <small>07:45 WIB · 28 g protein</small>
                        </div>
                        <span className="num">420 kkal</span>
                        <span className="d-chip">Tersimpan</span>
                      </div>
                      <div className="d-row">
                        <span className="d-thumb d-thumb--2" />
                        <div>
                          <b>Nasi, ayam panggang, sayur</b>
                          <small>12:30 WIB · 42 g protein</small>
                        </div>
                        <span className="num">640 kkal</span>
                        <span className="d-chip">Tersimpan</span>
                      </div>
                      <div className="d-row">
                        <span className="d-thumb d-thumb--3" />
                        <div>
                          <b>Kopi susu tanpa gula</b>
                          <small>15:10 WIB · 6 g protein</small>
                        </div>
                        <span className="num">140 kkal</span>
                        <span className="d-chip">Tersimpan</span>
                      </div>
                      <div className="d-row">
                        <span className="d-thumb d-thumb--4" />
                        <div>
                          <b>Pepes tahu &amp; tumis buncis</b>
                          <small>19:05 WIB · 16 g protein</small>
                        </div>
                        <span className="num">280 kkal</span>
                        <span className="d-chip d-chip--pending">Balas ya</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="ly-piece ly-piece--note d-card" aria-hidden="true">
                <div className="d-note__head">
                  <span className="d-note__dot" />
                  <span>Konfirmasi Telegram</span>
                </div>
                <div className="d-note__line">
                  <i className="ok">1</i>
                  <span>
                    Foto langsung <b>dihitung</b>
                  </span>
                </div>
                <div className="d-note__line">
                  <i className="ok">2</i>
                  <span>
                    Perkiraan <b>640 kkal · 42 g protein</b>
                  </span>
                </div>
                <div className="d-note__line">
                  <i className="ok">✓</i>
                  <span>
                    Balas <b>ya</b> → tersimpan hari ini
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Stage 1: Showcase */}
        <section id="alur" className="section" aria-labelledby="alur-heading">
          <div className="container">
            <div className="section__head">
              <h2 id="alur-heading">Kirim foto, balas ya</h2>
              <p className="lead section__lead">
                Setiap perkiraan hanya disimpan setelah kamu menyetujuinya.
              </p>
            </div>

            <WorkflowDeck />

            <div className="showcase-grid">
              <div className="exchange-well">
                <div className="exchange-well__head">
                  <span className="example-badge">Contoh</span>
                  <span className="exchange-well__meta">Simulasi percakapan Telegram</span>
                </div>
                <ul className="exchange-list" aria-label="Contoh percakapan pencatatan makanan">
                  <li className="exchange-row">
                    <span className="exchange-row__actor">Kamu</span>
                    <span className="exchange-row__body">
                      nasi, ayam panggang, sayur
                    </span>
                  </li>
                  <li className="exchange-row">
                    <span className="exchange-row__actor">BlancHealth</span>
                    <span className="exchange-row__body num">
                      Estimasi 640&#8239;kkal, 42&#8239;g protein, 68&#8239;g karbo, 18&#8239;g lemak. Balas ya untuk simpan.
                    </span>
                  </li>
                  <li className="exchange-row">
                    <span className="exchange-row__actor">Kamu</span>
                    <span className="exchange-row__body">ya</span>
                  </li>
                  <li className="exchange-row">
                    <span className="exchange-row__actor">Tersimpan</span>
                    <span className="exchange-row__body">
                      Masuk ke catatan terkonfirmasi. Total <span className="cmd-inline">/today</span> langsung diperbarui.
                    </span>
                  </li>
                </ul>
              </div>

              <figure className="photo-figure">
                <div
                  className="photo-slot"
                  data-slot="meal-photo"
                  data-alt="Foto makanan di atas piring gelap sebagai contoh kiriman Telegram"
                >
                  <img
                    src="/images/two-fried-eggs-1920.jpg"
                    width={1920}
                    height={1473}
                    alt="Dua telur mata sapi dengan lada hitam di atas wajan besi gelap"
                    style={{ objectPosition: "55% 45%" }}
                    loading="lazy"
                  />
                </div>
              </figure>
            </div>
          </div>
        </section>

        {/* Stage 2: Cara Kerja 3 Langkah + Product Screen */}
        <section id="cara-kerja" className="section section--wide-gap" aria-labelledby="produk-heading">
          <div className="container">
            <div className="section__head">
              <h2 id="produk-heading">Cara kerja dalam tiga langkah</h2>
              <p className="lead section__lead">
                Mulai dari chat Telegram pribadi, lalu pantau ringkasan harian dan tren di dashboard.
              </p>
            </div>

            <div className="pinned-grid">
              <div className="pinned-panels">
                <article className="pinned-panel">
                  <h3>01 · Buka bot di Telegram</h3>
                  <p>
                    Tekan Mulai di Telegram, kirim <span className="cmd-inline">/start</span>, lalu setujui pesan awal untuk mulai mencatat.
                  </p>
                </article>
                <article className="pinned-panel">
                  <h3>02 · Kirim foto makanan</h3>
                  <p>
                    Kirim foto piring atau tulis menu. Bot menghitung perkiraan kalori dan makro, lalu balas ya untuk menyimpan.
                  </p>
                </article>
                <article className="pinned-panel">
                  <h3>03 · Lihat catatan &amp; laporan</h3>
                  <p>
                    Pantau rekap harian lewat <span className="cmd-inline">/today</span>, laporan otomatis jam 21:00 WIB, atau buka dashboard pribadi.
                  </p>
                </article>
              </div>

              <div className="pinned-media">
                <div
                  className="product-slot"
                  role="img"
                  aria-label="Pratinjau dashboard pribadi BlancHealth menampilkan ringkasan kalori, hidrasi, tren tujuh hari, dan sinkronisasi wearable"
                >
                  <div className="pv-shell" aria-hidden="true">
                    <div className="pv-top">
                      <div className="pv-brand">
                        <BrandMark size={15} />
                        <span>BlancHealth</span>
                      </div>
                      <div className="pv-pills">
                        <span className="is-on">Beranda</span>
                        <span>Perangkat</span>
                        <span>Target</span>
                      </div>
                      <span className="pv-status">Wearable aktif</span>
                    </div>

                    <div className="pv-grid">
                      <div className="pv-card">
                        <div className="pv-card__head">
                          <strong>Asupan &amp; Tren 7 Hari</strong>
                          <span className="pv-badge num">1.480 kkal</span>
                        </div>
                        <div className="pv-kpis">
                          <div>
                            <small>Kalori</small>
                            <b className="num">1.480</b>
                          </div>
                          <div>
                            <small>Protein</small>
                            <b className="num">92 g</b>
                          </div>
                          <div>
                            <small>Langkah</small>
                            <b className="num">7,4 rb</b>
                          </div>
                          <div>
                            <small>Air</small>
                            <b className="num">1.650 ml</b>
                          </div>
                        </div>
                        <div className="pv-ribbon-wrap">
                          <svg viewBox="0 0 260 88" className="pv-ribbon-svg" aria-hidden="true">
                            <line
                              x1="0"
                              y1="44"
                              x2="260"
                              y2="44"
                              stroke="var(--color-rule)"
                              strokeDasharray="3 3"
                            />
                            <polygon
                              points="0,30 43,22 86,32 130,18 173,26 216,24 260,28 260,60 216,64 173,62 130,70 86,56 43,66 0,58"
                              fill="var(--data-water)"
                              opacity="0.22"
                            />
                            <polygon
                              points="0,36 43,31 86,37 130,29 173,34 216,33 260,35 260,53 216,55 173,54 130,59 86,51 43,57 0,52"
                              fill="var(--color-accent)"
                              opacity="0.52"
                            />
                            <line x1="173" y1="8" x2="173" y2="80" stroke="var(--color-accent)" strokeWidth="1.25" />
                          </svg>
                          <span className="pv-ribbon-pill num">08 · 1.480 kkal</span>
                        </div>
                      </div>

                      <div className="pv-side">
                        <div className="pv-card">
                          <div className="pv-card__head">
                            <strong>Kalori &amp; Makro</strong>
                            <span className="pv-muted num">74%</span>
                          </div>
                          <div className="pv-big num">
                            1.480 <small>/ 2.000 kkal</small>
                          </div>
                          <div className="pv-segs" aria-hidden="true">
                            {Array.from({ length: 18 }).map((_, i) => (
                              <span
                                key={i}
                                className={`pv-seg ${i < 13 ? "pv-seg--on" : ""}`}
                              />
                            ))}
                          </div>
                          <div className="pv-pair">
                            <div>
                              <small>Karbo</small>
                              <b className="num">164 g</b>
                            </div>
                            <div>
                              <small>Protein · Lemak</small>
                              <b className="num">92 g · 48 g</b>
                            </div>
                          </div>
                        </div>

                        <div className="pv-card pv-card--coach">
                          <div className="pv-card__head">
                            <strong>Tidur &amp; Coach</strong>
                            <span className="pv-muted">Whoop · Google Health</span>
                          </div>
                          <div className="pv-pair">
                            <div>
                              <small>Tidur semalam</small>
                              <b className="num">6 j 48 m</b>
                            </div>
                            <div>
                              <small>Berat badan</small>
                              <b className="num">68,4 kg</b>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Stage 3: Schedule Flow Band */}
        <section id="jadwal" className="section--band" aria-labelledby="jadwal-heading">
          <div className="container">
            <div className="section__head" style={{ marginBottom: "var(--space-xl)" }}>
              <h2 id="jadwal-heading">Laporan datang tanpa diminta</h2>
              <p className="lead section__lead">
                Ringkasan pagi, pembaruan perangkat, dan laporan malam dikirim otomatis tepat waktu.
              </p>
            </div>

            <ScheduleFlowDiagram />
          </div>
        </section>

        {/* Stage 4: Privacy & FAQ — 5fr / 7fr split */}
        <section id="privasi" className="section section--statement" aria-labelledby="privasi-heading">
          <div className="container priv-grid">
            <div className="statement-wrap">
              <h2 id="privasi-heading" className="statement-head">
                Foto makananmu langsung dihapus setelah dihitung.
              </h2>
              <p className="lead statement-body">
                Hanya hasil catatan makan yang kamu setujui yang tersimpan. Hapus semua data kapan saja lewat{" "}
                <span className="cmd-inline">/delete_data</span>.
              </p>
              <div className="priv-foot">
                <span>Foto tidak disimpan</span>
                <span>Wearable bersifat pilihan</span>
                <span>Tanpa iklan</span>
              </div>
              <div>
                <Link href="/privacy" className="btn btn--secondary">
                  Baca kebijakan privasi
                </Link>
              </div>
            </div>

            <FaqAccordion />
          </div>
        </section>

        {/* Stage 5: Commands & Specs Switcher */}
        <section id="perintah" className="section section--wide-gap" aria-labelledby="perintah-heading">
          <div className="container">
            <CommandMetricsSwitcher />
          </div>
        </section>

      </main>

      <footer className="site-footer site-footer--closing" aria-labelledby="mulai-heading">
        <div className="container closing-wrap">
          <div className="closing-card">
            <div className="closing-card__main">
              <div className="close-band__copy">
                <h2 id="mulai-heading" className="closing-head">
                  Mulai dari chat berikutnya
                </h2>
                <p className="lead section__lead">
                  Cukup siapkan kode undangan beta dan kunci Gemini milikmu, lalu kirim foto makanan pertamamu.
                </p>
              </div>
              <TelegramActionRow helperText="" />
            </div>

            <div className="closing-steps">
              <div className="closing-step">
                <span className="num">01</span>
                <div>
                  <strong>Kode undangan beta</strong>
                  <p>Aktifkan akunmu di Telegram.</p>
                </div>
              </div>
              <div className="closing-step">
                <span className="num">02</span>
                <div>
                  <strong>Kunci Gemini pribadi</strong>
                  <p>Disimpan aman untuk menghitung nutrisi.</p>
                </div>
              </div>
              <div className="closing-step">
                <span className="num">03</span>
                <div>
                  <strong>Kirim foto &amp; balas ya</strong>
                  <p>Catatan langsung masuk ke dashboard.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="site-footer__directory">
            <div className="site-footer__top">
              <p className="site-footer__statement">
                Catat seperlunya. Data tetap milikmu.
              </p>
              <nav className="site-footer__nav" aria-label="Tautan kaki halaman">
                <Link href="/app">Dashboard</Link>
                <Link href="/privacy">Privasi</Link>
                <a
                  href={TELEGRAM_BOT_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  Telegram
                </a>
              </nav>
            </div>
            <div className="site-footer__bottom">
              <span className="site-footer__brand">
                <BrandMark size={16} />
                <span>BlancHealth</span>
              </span>
              <p data-credits>
                Foto:{" "}
                <a
                  href="https://commons.wikimedia.org/wiki/File:Two_fried_eggs.jpg"
                  target="_blank"
                  rel="noreferrer"
                >
                  Balise42
                </a>
                , CC BY-SA 4.0 (Wikimedia Commons).
              </p>
            </div>
          </div>
        </div>
      </footer>
    </>
  );
}
