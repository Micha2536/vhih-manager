# vHiH Manager · Alpha 7.33

Lokale Modulverwaltung für homee. Auf Port **8100** kannst du HiH und MQTT Discovery gleichzeitig nutzen. Unter **Anbindung → HiH + MQTT** wählst du den Weg pro Gerät. Die bisherigen Betriebsarten bleiben verfügbar. Die Standalone-Hue-Bridge bleibt ein separates Projekt.

## Schnellstart direkt von GitHub

Für eine **Neuinstallation auf Raspberry Pi OS 64 Bit** (Bookworm oder Trixie) öffne ein Terminal im gewünschten übergeordneten Ordner. Der Befehl legt dort `vhih-manager` an. Wenn der Manager schon installiert ist, gehe zum [Git-Update](#update-mit-git) oder zum [Archiv-Update](#archiv-update).

Für den Download brauchst du kein GitHub-Konto. Für HiH und den späteren Parallelbetrieb kopiere den ganzen Block ins Terminal. Für reinen MQTT-Betrieb ersetze die letzte Zeile durch `bash install.sh --mqtt`.

```bash
sudo apt update &&
sudo apt install -y git &&
git clone https://github.com/Micha2536/vhih-manager.git &&
cd vhih-manager &&
bash install.sh
```

Der Installer fragt vor der Installation fehlender Docker-Pakete nach. Starte ihn als normaler Benutzer. Nach dem Start des Managers kannst du bei angeschlossenem USB-Stick auch [Z-Wave JS UI einrichten](#z-wave-js-ui). Falls der Build abbricht, kannst du im Projektordner mit `bash install.sh` fortfahren.

1. Öffne die am Ende angezeigte **Panel-Adresse** im Browser. Der Standardport ist `8100`. Bei belegten HiH-Ports kann der Manager über Ethernet eine eigene IP erhalten.
2. Zeige im Projektordner mit `cat data/access.json` die Zugangsdaten an. Melde dich im Panel als `admin` mit dem Passwort aus dem Feld `admin` an. Für HiH verwendest du `homee` und das Passwort aus dem Feld `homee`. Halte beide Passwörter privat.
3. Richte unter **Module** dein erstes Gerät ein und wähle unter **Anbindung** den Weg zu homee. Für [VELUX ACTIVE](#velux-active-einrichten) genügen zur Gerätesuche die E-Mail-Adresse und das Passwort deines VELUX-Kontos.

### Neuinstallation bei belegten Ports

Läuft schon eine andere Bridge auf dem Pi, kannst du für den Manager eine eigene IP anfordern. Verbinde den Pi per Ethernet mit einem Netzwerk, das DHCP und mehrere MAC-Adressen am LAN-Port zulässt. Führe diesen Block **anstelle des Schnellstarts** aus. Er ist für die erste Manager-Installation auf dem Pi gedacht.

```bash
sudo apt update &&
sudo apt install -y git &&
git clone https://github.com/Micha2536/vhih-manager.git &&
cd vhih-manager &&
bash install.sh --macvlan auto &&
cat data/access.json
```

Der Manager hat eine eigene MAC-Adresse. Reserviere die angezeigte IP im Router. Öffne von einem anderen Gerät im LAN `http://<Manager-IP>:8100/`. Gib auch in homee die neue IP ein. Das bestehende System behält seine Adresse und Ports. Die Passwörter aus `data/access.json` sind privat.

Der normale Schnellstart erkennt belegte HiH-Ports (TCP 7681 oder UDP 15263) automatisch. Wenn nur der Panel-Port 8100 belegt ist, kannst du beim ersten Start alternativ mit `PANEL_PORT=8101 bash install.sh` einen freien Panel-Port auf der Pi-IP wählen. Bei Updates bleibt die Netzwerkwahl in `.env` gespeichert.

### Update mit Git

Wenn du den Manager mit `git clone` installiert hast, öffne den Ordner `vhih-manager` und führe den folgenden Block aus. Er sichert zuerst `data/` und `.env`, lädt die Änderungen und startet den Installer. Bewahre die Sicherung privat auf.

```bash
(umask 077 && tar -czf "vhih-sicherung-$(date +%Y%m%d-%H%M%S).tar.gz" data .env) &&
git pull --ff-only &&
bash install.sh
```

![Modulübersicht mit Testlicht](docs/manager.png)

## vHiH-Expertenmodus

Wähle beim Anlegen im Modul den Übertragungsweg **homee in homee** und anschließend **vHiH-Expertenmodus**. Die Vorschau speichert noch nichts. Bei bestehenden Geräten öffnest du den Editor unter **Geräte → Gerät aufklappen → vHiH-Expertenmodus**. Auch automatisch erkannte Hue-Geräte kannst du dort anpassen.

- Gib dem Gerät für homee einen eigenen Namen, ein Symbol und ein Node-Profil. Der Suchdialog enthält die 381 Attributtypen, 146 Profile und 80 Node-Symbole des vorliegenden homee-Katalogs sowie das Standardsymbol. Suche nach Namen, ID oder Symbolkennung. Weitere Typen und Profile lassen sich als Zahl, Symbole als `nodeicon_…` eingeben. Du kannst auch eine Profil-ID eingeben. Welche Profile die App darstellt, hängt von den gewählten Attributen ab.
- Aktiviere die gewünschten Attribute und benenne sie. Die Liste enthält die vom Modul bereitgestellten Funktionen. Die Attribut-ID bleibt erhalten. Wähle den homee-Attributtyp aus der Liste oder gib eine eigene Typ-ID ein. Die Einheit ist frei wählbar (% und °C im Klartext). Die Werte und Grenzen werden nicht umgerechnet. Bei gleichem Typ erhalten die Attribute unterschiedliche Instanzen. Für **editable 1** ist ein passendes Steuerziel erforderlich. **editable 0** sperrt Schreibbefehle.
- **Statusquelle** bestimmt den angezeigten Ist- und Sollwert. **Steuerziel** bestimmt den Empfänger eines homee-Befehls. **Nur lesen** sperrt Befehle für dieses vHiH-Attribut. Alle Attribute desselben Geräts stehen als Statusquelle zur Wahl, auch ausgeblendete. Suche nach Namen oder ID. Nur das Steuerziel muss zu Typ, Einheit und Bereich des ursprünglichen Kanals passen. Bei abweichendem Wertebereich eines steuerbaren Attributs liefert die Quelle ausschließlich Text. Die Zahlenwerte stammen dann vom Steuerziel.
- Beispiel für einen Shelly mit zwei Relais. Wählst du Kanal 0 als Quelle und Kanal 1 als Ziel, schaltet homee Kanal 1. Die Anzeige folgt weiterhin Kanal 0. Für die direkte Rückmeldung wähle auf beiden Seiten denselben Kanal.
- Mit **Modulvorgabe** und anschließendem Speichern entfernst du die eigene Zuordnung. Prüfe vor dem Speichern vorhandene Automationen. Der Dienst startet neu. Lokale Bedienung und MQTT verwenden weiterhin die ursprünglichen Modulkanäle.


## Parallelbetrieb einrichten

Starte bei einer Neuinstallation mit dem [Schnellstart](#schnellstart-direkt-von-github) und der Standardoption `bash install.sh`. Für parallelen Betrieb neben einer weiteren HiH-Bridge müssen TCP 7681 und UDP 15263 auf einer eigenen IP erreichbar sein. Der Installer prüft die Ports und kann über Ethernet Macvlan einrichten. Für eine bereits mit `--mqtt` eingerichtete Installation bei Portkonflikten zuerst `bash install.sh --macvlan` auf einem geeigneten Ethernet-Host verwenden.

1. Geräte über **Module** einrichten. Wenn du bereits HiH nutzt, kannst du die bisherige Kopplung beibehalten.
2. Unter **Anbindung → HiH + MQTT** die IP des homee-Brokers und den Port eintragen. Im Regelfall ist das die homee-IP und Port 1883.
3. Pro Gerät **homee in homee**, **MQTT Discovery** oder **Nur lokal** wählen. Nur für kompatible Geräte wird MQTT angeboten. Mindestens ein MQTT-Gerät auswählen und bei Bedarf **Steuern** freigeben. Beim Wechsel aus dem reinen HiH-Modus sind die bisherigen Geräte mit HiH vorbelegt. Im Parallelbetrieb bleiben neu hinzukommende Geräte zunächst lokal.
4. **Anbindung übernehmen** und beide Verbindungsanzeigen prüfen. Bei einer Erstinstallation die virtuelle Bridge einmal über „homee in homee“ hinzufügen. Die MQTT-Geräte meldet der Manager separat an.

Ein Gerät wird nur über den gewählten Weg angeboten. Auch Befehle und Statusmeldungen werden getrennt. Das Panel kann weiterhin alle Geräte bedienen. Beim Wechsel des Wegs können alte Einträge in homee bestehen bleiben. Die internen IDs und Regeln in homee werden nicht automatisch verschoben.

## Archiv-Update

Dieser Weg ist für Installationen aus dem TAR-Archiv gedacht.

Kopiere `vhih-manager-alpha7.33.tar.gz` direkt in den vorhandenen Projektordner `vhih-manager` neben `install.sh`. Öffne diesen Ordner im Terminal und führe dort die folgenden Befehle aus. Der erste Befehl sichert `data/` und `.env` im selben Ordner. Bewahre die Sicherung privat auf. Bestehende Gerätezuordnungen und der gewählte Modus bleiben beim Update erhalten. Der Parallelbetrieb wird erst nach Auswahl im Panel aktiv.

```bash
(umask 077 && tar -czf "vhih-sicherung-$(date +%Y%m%d-%H%M%S).tar.gz" data .env) &&
tar -xzf vhih-manager-alpha7.33.tar.gz --strip-components=1 &&
bash install.sh
```

## Alternative Neuinstallation aus dem Archiv

Mit `bash install.sh` sind die Portprüfung und HiH aktiv. Für eine reine MQTT-Installation stattdessen `bash install.sh --mqtt` verwenden.

Für eine neue Installation unter Raspberry Pi OS 64 Bit. Öffne im Terminal den Ordner, in dem das Archiv liegt. Führe den Block als normaler Benutzer aus. Er legt darin den Projektordner `vhih-manager` an. Ein vorhandener Ordner wird absichtlich nicht überschrieben.

```bash
mkdir vhih-manager &&
tar -xzf vhih-manager-alpha7.33.tar.gz -C vhih-manager --strip-components=1 &&
cd vhih-manager &&
bash install.sh &&
cat data/access.json
```

Der Installer fragt vor der Installation fehlender Docker-Pakete. Bei einem abgebrochenen Build im vorhandenen Ordner mit `bash install.sh` fortsetzen. Die Auswahl der Erstinstallation bleibt in `.env` gespeichert.

1. Öffne die angezeigte Adresse im LAN, z. B. `http://<Pi-IP>:8100/`. Melde dich mit `admin` und dem Passwort im Feld `admin` an. Teile die Datei mit niemandem.
2. Für den Parallelbetrieb folge jetzt den vier Schritten oben. Für den MQTT-Einzelbetrieb gilt Folgendes. Mit `--mqtt` startet eine neue Installation im Modus **Nur lokal**. Es werden keine HiH-Ports geöffnet und es wird noch nichts an homee übertragen. Ein eigener Broker im Container ist nicht nötig.
3. Lege unter **Module → Testlicht** ein virtuelles Licht an. Prüfe unter **Geräte** den Schalter und den Dimmer. Testlichtwerte werden beim Neustart zurückgesetzt.
4. Öffne **Anbindung → MQTT Discovery**. Trage die lokale IPv4-Adresse des homee-Brokers und dessen Port ein, normalerweise 1883. Wähle für das Testlicht **MQTT Discovery** in der Geräteliste. Aktiviere **Steuern** zusätzlich, wenn homee Befehle senden darf. Übernimm die Auswahl.
5. Prüfe, ob das Panel den Broker als verbunden anzeigt, ob homee das Gerät anlegt und ob von beiden Seiten aus Schalten und Dimmen funktionieren. Die Anzeige „Verbunden“ bestätigt nur die MQTT-Verbindung. Für MQTT ist keine HiH-Kopplung erforderlich.

![MQTT-Auswahl mit Beispieldaten](docs/mqtt.png)

## Geräte und Module

Klicke auf eine Modulkachel, um die zugehörigen Geräte zu sehen. Mit **Bearbeiten** öffnest du die Einstellungen eines Geräts. **← Alle Module** führt zurück zur Übersicht. Über **＋** auf der Kachel legst du direkt ein Gerät an. Bei Hue übernimmt die Bridge die Geräte automatisch. Im aufgeklappten Geräteeintrag kannst du einen eigenen Anzeigenamen vergeben. Der Name in der Hue-App bleibt erhalten.

- **Philips Hue** · Auf `/hue` die lokale IP der physischen Hue Bridge speichern, die Link-Taste drücken und koppeln. Danach den Dienst starten oder neu starten. Die übernommenen Lampen, Räume, optionalen Zonen, unterstützten Taster und Sensoren erscheinen automatisch. Helligkeit, Farbe und Weißtemperatur stehen je nach Ausstattung zur Verfügung. Panel, Ereignisabruf mit Ruheprüfung, Live-Log und Diagnose stammen aus dem Hue-Projekt.
- **Z-Wave JS UI** · [Server einrichten oder vorhandenen Server verwenden](#z-wave-js-ui).
- **Sonos** · [Räume suchen und steuern](#sonos).
- **Roborock** · [Saugroboter anmelden und steuern](#roborock).
- **Bosch Home Connect** · [Hausgeräte über das Home-Connect-Konto überwachen](#bosch-home-connect).
- **Bosch Smart Home** · [Controller koppeln und Geräte auswählen](#bosch-smart-home).
- **Shelly** · Schalter und Steckdosen ab Gen 2 mit lokaler RPC-Schnittstelle ohne Passwort. Pro Shelly wird ein Gerät mit einzeln schaltbaren Kanälen angelegt. Der Manager fragt den Zustand alle zehn Sekunden ab.
- **Testlicht** · Virtueller Schalter und Dimmer ohne Hardware. Die Spalte „Manuell angelegte Geräte“ dient der Verwaltung. Schalten und Dimmen erfolgt unter „Geräte“.
- **Modbus TCP und MQTT-Eingang** · Messwerte eines Geräts zusammenfassen. Über MQTT sind auch Schalter möglich.
- **MotionBlinds und VELUX ACTIVE** · Position eines Antriebs lesen und ändern. MotionBlinds erkennt Motoren nach Eingabe der Gateway-IP und des Secretcodes.
- [homee-Tool öffnen ↗](http://homee-tool.de/)

Manuell angelegte Geräte behalten beim Pausieren ihre IDs ab 10000. Der Manager bricht bei ID-Konflikten ab. Änderungen an Geräten oder Anbindung starten den gemeinsamen Dienst neu. Die Weboberfläche bleibt erreichbar.

### Roborock

Ab Alpha 7.26 enthält das 64-Bit-Image für ARM64 und AMD64 die Python-Laufzeit und [python-roborock 6.2.1](https://pypi.org/project/python-roborock/6.2.1/). Der erste Build lädt zusätzliche Pakete. Auf ARM32 bleiben die anderen Module verfügbar. Die Roborock-Anbindung ist eine Beta für Geräte mit V1- oder B01-Q10-Protokoll. Voraussetzung sind Internetzugang und ein in der Roborock-App eingerichtetes Konto.

1. Unter **Module → Roborock → ＋ Roboter anlegen** die E-Mail-Adresse der Roborock-App eintragen. **Code anfordern** anklicken. Den Dialog geöffnet lassen.
2. Den zugeschickten Einmalcode eingeben und **Anmelden** wählen. Das Konto gilt für alle Roboter. Eine erneute Anmeldung ersetzt die Sitzung. Der Manager speichert die Sitzung in `data/roborock.json`. Schütze diese Datei und deine Backups. Den Code speichert der Manager nicht auf der Festplatte.
3. **Roboter abrufen**, Geräte auswählen und bei Bedarf umbenennen. Bei weiteren Importen genügt die gespeicherte Sitzung. Je nach Betriebsart lokal, HiH oder MQTT auswählen und speichern. Für MQTT-Steuerung die Schreibfreigabe aktivieren.
4. Unter **Geräte** stehen Start, Pause, Stopp und Rückkehr zur Ladestation bereit. Der Manager fragt den Status während der Reinigung und Rückfahrt alle 15 Sekunden ab, sonst alle 45 Sekunden. Nach einem Befehl fragt er nach etwa 1,5 Sekunden erneut ab. Bei Verbindungsfehlern verlängert er die Wartezeit.

HiH verwendet das Impulsrelais-Profil 43 und das Symbol `nodeicon_remote`. Start/Fortsetzen, Pause, Stopp und Rückkehr zur Station sind Impulse des Typs 304 mit eigenen Instanzen. Der Betriebsstatus zeigt den tatsächlichen Zustand. MQTT Discovery verwendet zurückspringende Schalter am selben Gerät.

**Roborock-Status ab Alpha 7.33**

Die Gerätezuordnung folgt wieder der Reihenfolge von Alpha 7.30. Standardmäßig aktualisieren Statusmeldungen nur den Statuskanal. Zum Testen im Expertenmodus bei „Start / Fortsetzen“ die Statusquelle „Status“ wählen, Typ 304, Einheit `text`, Bearbeitbar 1 und Steuerziel „Start / Fortsetzen“ verwenden. Der Taster übernimmt dann den gemeldeten Ist- und Sollwert (0 oder 1) und den Text. Der Wert kann während der Reinigung auf 1 bleiben. Für das normale Rückspringen wieder den Taster selbst als Quelle wählen. Der separate Status verwendet Typ 2 und die Einheit `text`. In `data` steht der gemeldete Zustand, etwa „Lädt“, „Raumreinigung“ oder „Pausiert“. Bei einer aktiven Reinigung sind `current_value` und `target_value` 1, sonst 0. Bei Profil 43 kann die Geräteübersicht der homee-App weiterhin Striche zeigen. Bei falschen Tastenbeschriftungen zunächst über den Manager bedienen und die Zuordnung in homee überprüfen.

**Reinigung auswählen (V1, Beta ab Alpha 7.27)**

Öffne unter **Geräte** deinen Roboter und klappe **Räume, Zonen und Reinigungsmodus** auf. Wähle einen oder mehrere Räume, zeichne bis zu fünf Rechtecke auf der aktuellen Karte oder wähle die gesamte Wohnung. Jede Zone muss mindestens 50 × 50 cm groß sein. Der Manager lädt die Karte bei Bedarf und schreibt sie nicht auf die Festplatte. Ohne kalibrierte Karte entfällt die Zonenauswahl.

Wähle den gewünschten Modus oder behalte die Geräteeinstellung bei. Die angebotenen Modi hängen vom Modell ab. Ein Moduswechsel kann auch nach dem Auftrag bestehen bleiben. Starte die Auswahl mit der Schaltfläche unter dem Modus. Bei einem Etagenwechsel oder nach zehn Minuten die Auswahl neu laden. Zum Fortsetzen einer pausierten Reinigung den oberen Startknopf verwenden. Die bisherigen HiH- und MQTT-Kanäle bleiben erhalten.

**Reinigungsprogramme ab Alpha 7.29**

Wähle Bereich und Modus am Roboter, öffne **Als Reinigungsprogramm speichern** und vergib einen Namen. Beim Speichern startet der Bridge-Dienst neu. Es wird keine Reinigung ausgelöst. Jedes Programm erscheint als eigener Impulstaster am Roboter und übernimmt dessen Anbindung und MQTT-Schreibfreigabe. Unter **Ersetzen** kannst du ein Programm mit derselben Attribut-ID neu belegen. Weitere Programmstarts sind während eines Befehls und vier Sekunden danach gesperrt.

Beim Update von 7.28 übernimmt der Manager die bisherigen Programme und reserviert ihre alten Geräte-IDs. War ein Programm pausiert, kannst du es durch Ersetzen wieder aktivieren. Wenn der Roboter bisher nur lokal eingebunden war, wähle für ihn unter **Bearbeiten** den gewünschten Übertragungsweg. Prüfe Homeegramme, die bisher ein separates Gerät oder den alten Ein/Aus-Schalter verwendet haben. Zum Pausieren gibt es jetzt einen eigenen Taster. Ein bereits in homee gespeichertes Gerät wird durch das Update nicht automatisch aus homee gelöscht.

Gespeichert werden Etage, Modus und gegebenenfalls Raumkennungen und Namen oder Zonenkoordinaten. Nach einer neuen Kartierung Zonen vor dem nächsten automatischen Start neu auswählen, da sich die Koordinaten auch bei gleicher Etagenkennung ändern können.

### Bosch Home Connect

Programmfortschritt ist ein schreibgeschützter Dimmwert (Typ 2, 0–100 %). Restlaufzeit (Typ 214) gibt die auf volle Minuten aufgerundete Restzeit an. Auch MQTT meldet diese Werte numerisch. Alte Standard-Textfelder wechseln mit dem Update auf die neuen Typen. Die IDs bleiben erhalten. Falls du früher eines der beiden Felder mit einer anderen Textquelle vertauscht hast, wird die nicht mehr kompatible Verknüpfung auf die eigene Quelle zurückgesetzt. Bitte prüfe in diesem Fall die Zuordnung vor dem Einsatz in Automationen.

Im vHiH-Expertenmodus stehen zusätzlich die vom Manager beobachteten einfachen Werte aus Status, aktiven Programmoptionen und STATUS-/NOTIFY-Ereignissen als Textquellen zur Wahl. Nach dem Eintreffen neuer Werte den Dialog erneut öffnen. Die Auswahl der homee-Typen ändert weder die API-Berechtigungen noch den Datentyp der Quelle. Für **Backofen und Geschirrspüler** verwendet der Manager bei HiH ab Alpha 7.25 das am Backofen getestete Profil **2000** mit Standardsymbol. Alle vier Attribute sind schreibgeschützt.

| Anzeige | homee-Typ | Einheit | Instanz |
|---|---:|---|---:|
| Betriebszustand | 45 | text | 0 |
| Tür | 45 | text | 1 |
| Programmfortschritt | 3 | % | 0 |
| Restlaufzeit | 214 | min | 0 |

Typ 3 zeigt hier den Fortschritt in Prozent an. Verwende diesen Wert weder als Leistung noch für Energieberechnungen. Im Manager bleibt die Quelle Typ 2. Die bestehende Zuordnung mit Profil 6002 wird beim Laden auf die vier Angaben umgestellt. Der Gerätename und zusätzlich gewählte Quellen bleiben erhalten. Bei bisherigen Profilen 0 und 2000 wird der Standardfortschritt auf Typ 3 umgestellt, Profil 0 auf 2000. Neue manuelle Änderungen bleiben möglich. **Modulvorgabe** stellt die vier Werte wieder her.

Diese erste Version liest Hausgeräte aus der Home-Connect-Cloud. Der Bosch Smart Home Controller bleibt ein separates lokales Modul. Der Manager startet und beendet keine Programme.

1. Registriere eine Anwendung im [Home Connect Developer Portal](https://developer.home-connect.com/) für dein Home-Connect-Konto. Wähle den [OAuth Device Flow](https://api-docs.home-connect.com/authorization/) für einen öffentlichen Client ohne Client-Secret. Verwende den Produktivzugang für echte Hausgeräte.
2. Unter **Module → Bosch Home Connect → Hausgeräte anlegen** die Client-ID eintragen und **Konto verbinden** wählen. Öffne den angezeigten Link, gib den Freigabecode ein und bestätige den Lesezugriff bei Home Connect. Lasse das Panel währenddessen geöffnet. Die Freigabe gilt für ein gemeinsames Konto. Der Manager speichert Tokens in `data/homeconnect.json`. Behandle diese Datei und Sicherungen vertraulich.
3. **Hausgeräte abrufen**, Geräte markieren und Namen festlegen. Wähle den Ausgabeweg. Für HiH lassen sich die Attribute im Expertenmodus auswählen. Die Vorschau zeigt das vorgesehene HiH-Profil.
4. Überprüfe unter **Geräte** den Betriebszustand. Tür, Programmfortschritt und Restzeit werden angezeigt, soweit das Gerät sie meldet. Ein Strich steht für fehlende Werte. Der Manager lädt den Status beim Verbindungsaufbau und hört anschließend auf [Ereignisse](https://api-docs.home-connect.com/events). Bei Ausfällen erfolgt ein erneuter Verbindungsversuch mit Wartezeit. Für MQTT Discovery gibt es ausschließlich Sensoren.

### Z-Wave JS UI

Unter **Module → Z-Wave JS UI → Anlernen, entfernen oder übernehmen** die Serveradresse prüfen. **Gerät anlernen** oder **Gerät entfernen** wählen und auf „Controller bereit“ warten. Erst dann die Taste am Gerät laut Hersteller betätigen. Der Manager zeigt die vom Controller gemeldete Node-ID an. Ein Stopp allein bestätigt keine Änderung. Nach 60 Sekunden fordert der Manager den Abbruch an. Für S2 mit PIN direkt Z-Wave JS UI verwenden. Ohne Verschlüsselung nur für Altgeräte wählen.

Nach dem Anlernen auf das Interview warten, **Geräte abrufen** und das Gerät übernehmen. Beim Entfernen gilt die Exklusion für das nächste am Gerät ausgelöste Verfahren, auch bei fremden Netzen. Gespeicherte Manager-Einträge separat prüfen und vor Wiederverwendung einer Node-ID bereinigen.


**Vorhandener Server** · Wenn Z-Wave JS UI schon läuft, verwende diesen Server direkt. Der Installer prüft typische Namen und Images laufender und gestoppter Container, den gleichnamigen Dienst und die TCP-Ports 8091 und 3000. Bei einem Treffer überspringt er die Installation. Eigene Installationen unter anderen Namen und Ports oder auf anderen Rechnern können unerkannt bleiben. Verwende einen Stick immer nur mit einem Treiber.

**Neuer Server auf dem Pi** · Stecke den Stick vor der interaktiven Installation ein. Der Installer zeigt die seriellen Geräte an. Wähle ausschließlich den passenden freien Z-Wave-Stick. Enter überspringt die Einrichtung. Bei einem bereits installierten Manager kannst du den Dialog im Projektordner mit `bash install.sh --zwave` separat aufrufen.

- **j** installiert Z-Wave JS UI direkt als eigenen Docker-Container. Das Image ist auf Version 11.28.1 festgelegt. Die Einstellungen liegen im unabhängigen Docker-Volume `vhih-zwave-store`. Sichere dessen Inhalt separat, insbesondere die Netzwerkschlüssel. Das normale Manager-Backup umfasst dieses Volume nicht.
- **p** richtet nach Bestätigung einen systemweiten systemd-Pfadwächter mit einem festen Installationsbefehl ein. Der ausgewählte Stick und die IP stehen im Dienst. Danach unter **Module → Z-Wave JS UI → Geräte anlegen → Z-Wave JS UI installieren** die Installation anfordern. Das Panel erhält keinen Docker-Socket. Die Bestätigung im Panel belegt nur die Anforderung. Den Verlauf zeigt `sudo journalctl -u vhih-zwave.service -n 40`. Mit `sudo systemctl disable --now vhih-zwave.path` lässt sich die Freigabe abschalten. Der Helfer setzt systemd, /usr/bin/docker und einen Projektpfad ohne Leer- oder Sonderzeichen voraus.

Öffne nach dem Download **Z-Wave JS UI öffnen** oder http://PI-IP:8091/ mit der angezeigten LAN-IP des Pi. Richte die Anmeldung ein, wähle unter Z-Wave den Anschluss `/dev/zwave` und konfiguriere das Funknetz. Für ein bestehendes Netz dessen Schlüssel übernehmen. Beachte die [offizielle Ersteinrichtung](https://github.com/zwave-js/zwave-js-ui/blob/master/docs/getting-started/quick-start.md). Reserviere die Pi-IP im Router. Gib die Ports nur im vertrauenswürdigen Heimnetz frei. Bei einem Manager im Macvlan ist der Docker-Host über seine LAN-IP üblicherweise nicht direkt erreichbar. Nutze dort einen externen Z-Wave-Server oder richte einen separaten Netzpfad zum Host ein.

**Verbindung zum Manager**

Der Manager verbindet sich mit einer laufenden Z-Wave JS UI. Der USB-Stick bleibt bei dieser Installation. Dort lernst du Geräte an und verwaltest das Funknetz. Für den Import sind weder ein zweiter Treiber noch Home Assistant oder ein MQTT-Broker nötig.

1. In Z-Wave JS UI unter **Einstellungen → Home Assistant** den [WS Server aktivieren](https://github.com/zwave-js/zwave-js-ui/blob/master/docs/homeassistant/homeassistant-official.md) und die Einstellungen speichern. Der [Z-Wave JS Server](https://github.com/zwave-js/zwave-js-server) verwendet standardmäßig TCP 3000. Bei Docker muss der Port vom Manager aus erreichbar sein.
2. Unter **Module → Z-Wave JS UI → ＋ Geräte anlegen** die private IPv4-Adresse des Servers und seinen WS-Port eintragen. Bei beiden Diensten auf demselben Pi im Host-Netz die LAN-IP des Pi verwenden. Die Verbindung nutzt unverschlüsseltes `ws://` ohne Anmeldung. Den Port nur im vertrauenswürdigen Heimnetz freigeben.
3. **Geräte abrufen** anklicken. Die Liste zeigt Node-ID, vorgeschlagenes Profil und erkannte Attribute. Bereits angelegte Knoten sind markiert. Fehlende Werte bei batteriebetriebenen Geräten können ein noch laufendes Interview bedeuten. Nach dem Aufwecken erneut abrufen.
4. Geräte auswählen, eindeutige Namen vergeben und Übertragungsweg wählen. Unter **Anbindung** lassen sich HiH und MQTT Discovery aktivieren. Für MQTT-Befehle zusätzlich die Schreibfreigabe setzen. Die Zuordnung gilt für die aktuelle Auswahl.
5. Unter **Geräte** zuerst einen Schalter prüfen. In Z-Wave JS UI schalten und die Rückmeldung im Manager kontrollieren. Danach den Rückweg testen.

![Z-Wave JS UI mit Beispieldaten](docs/zwave.png)

Die erste Version unterstützt binäre Schalter, Dimmer, Tür- und Fensterkontakte, Bewegung, Temperatur, Luftfeuchte, Helligkeit, Batterie, Leistung und Energie, soweit die passenden Z-Wave-Werte vorliegen. Die Kanäle bleiben als Instanzen in einem Gerät. Für Thermostate, Türschlösser, Antriebe und herstellerspezifische Funktionen gibt es noch keine eigene Steuerung. Unterstützte Messwerte solcher Geräte können trotzdem erscheinen.

Bei Verbindungsverlust versucht der Manager nach fünf Sekunden erneut, das Gateway zu erreichen. Er prüft Home-ID, Node-ID, verfügbare Modellkennungen und die gespeicherten Funktionen. Nach dem Ersetzen eines Geräts im Funknetz die Zuordnung prüfen, da ein baugleiches Ersatzgerät dieselben Modellkennungen haben kann. Eine neue IP lässt sich unter **Bearbeiten** pro Gerät speichern. Die Integration wurde mit einem simulierten Server getestet.

### Sonos

1. Wähle **Module → Sonos → ＋ Räume anlegen** und klicke auf **Räume suchen**. Die Suche läuft lokal über SSDP (UDP 1900). Falls Multicast im Netzwerk nicht ankommt, trage die IPv4-Adresse eines erreichbaren Lautsprechers ein und wiederhole die Suche. Der Manager muss die Lautsprecher über TCP 1400 erreichen.
2. Markiere die gewünschten Räume, prüfe die Anzeigenamen und wähle den Übertragungsweg. Die Einrichtung benötigt keine Sonos-Zugangsdaten. Die Suche startet keine Wiedergabe.
3. Öffne unter **Geräte** einen Raum. Prüfe die Lautstärke zuerst bei niedrigem Pegel. Wähle bei Bedarf in der Sonos-App eine Quelle aus. **Start**, **Pause**, **Stopp**, **Zurück** und **Weiter** steuern die aktuelle Gruppe, soweit die Quelle das unterstützt. **Lautstärke** und **Stumm** gelten für den einzelnen Raum.

![Sonos-Gerätesuche mit Beispieldaten](docs/sonos.png)

Der Manager fragt den Status alle fünf Sekunden und nach Befehlen ab. Titel und Interpret bleiben im Panel. Die Sonos-App verwaltet die Gruppen. Verdeckte Gruppenmitglieder wie gekoppelte Satelliten erscheinen nicht als eigene Räume. Falls sich eine IP ändert, kannst du sie unter **Bearbeiten** anpassen. Der Manager prüft die Lautsprecherkennung vor dem Steuern.

- **HiH** verwendet Profil 15 mit dem Lautsprecher-Symbol (`nodeicon_speaker`). Ein und Aus entsprechen Start und Pause. Die Dimmstufe ist die Lautstärke in Prozent. Ein Lautstärkebefehl allein startet keine Wiedergabe. Der zweite Dimmer „Sender“ ist schreibgeschützt (Typ 2, Instanz 1). Er überträgt den Sendernamen in `data` mit `unit: "text"`. Ohne Sendernamen erscheint „–“. Die Textanzeige in homee ist experimentell.
- **MQTT Discovery** meldet Wiedergabe und Stummschaltung als Schalter und Lautstärke als Zahlenwert (0–100). Schalten erfordert die separate Schreibfreigabe. Die Darstellung der Zahlenkomponente hängt vom Empfänger ab.

Mit simulierten Sonos-Antworten getestet. Der lokale Ablauf orientiert sich an [SoCo Discovery](https://github.com/SoCo/SoCo/blob/master/soco/discovery.py) und den [UPnP-Diensten](https://github.com/SoCo/SoCo/blob/master/soco/services.py). Gruppenerstellung, Favoriten und Sprachausgabe sind in dieser Version nicht enthalten.

### Bosch Smart Home

1. Öffne das Panel zur Kopplung über HTTPS oder einen SSH-Tunnel. Im Host-Modus kannst du auf deinem Rechner mit `ssh -L 18100:127.0.0.1:8100 BENUTZER@PI-IP` einen Tunnel aufbauen und im Browser `http://127.0.0.1:18100/` aufrufen. Normales HTTP im LAN überträgt das Systempasswort zum Pi unverschlüsselt.
2. Wähle **Bosch Smart Home → ＋ Geräte anlegen**. Gib die lokale IPv4-Adresse ein. **Vor der ersten Prüfung** die Taste am Controller II kurz drücken, beim ersten Modell bis die LEDs blinken. Klicke dann auf **Controller prüfen**.
3. Prüfe den Fingerabdruck für TCP 8443 anhand einer vertrauenswürdigen Quelle. Bestätige das Zertifikat, gib dein Bosch-Systempasswort ein und wähle **Koppeln und Geräte abrufen**. Bei einem abweichenden Zertifikat für TCP 8444 prüfe und bestätige auch dieses. Bei einem Ausfall auf 8444 einfach erneut prüfen. Die Registrierung bleibt gespeichert. [Kopplung bei Bosch](https://github.com/BoschSmartHome/bosch-shc-api-docs/blob/master/postman/README.md)
4. Wähle die gewünschten Geräte, passe ihre Namen an und lege den Übertragungsweg fest. Teste zunächst einen Raum über HiH. Ändere die Solltemperatur um 0,5 °C und kontrolliere die Rückmeldung in der Bosch-App. Stelle danach den vorherigen Wert wieder ein.

![Geräteauswahl am Bosch-Controller mit Beispieldaten](docs/bosch.png)

Die Suche listet alle von der lokalen Schnittstelle zurückgegebenen Geräte. Die Raumregelung fasst zugehörige Thermostate zusammen. Jedes Ventil erhält eine eigene Instanz. Die Zuordnung wird beim Import gespeichert. Später hinzugefügte Ventile sind separat auswählbar. Bei geänderter Raumzuordnung werden Befehle gesperrt.

- **Panel und HiH** unterstützen die Solltemperatur der Raumregelung von 5 bis 30 °C in Schritten von 0,5 °C sowie Ein/Aus für unterstützte Schalter. Der Manager fragt alle 30 Sekunden und nach Befehlen erneut ab.
- **MQTT Discovery** meldet Messwerte und Zustände. Nur Ein/Aus lässt sich für MQTT-Befehle freigeben. Die Anzeige hängt von den unterstützten Komponenten des Empfängers ab.
- **Weitere Geräte** melden einfache Zustände, soweit verfügbar. Ohne auswertbare Dienste erscheint nur der Gerätestatus. Komplexe Daten, Ereignisfolgen und weitere Steuerbefehle sind noch nicht umgesetzt. Die Tests verwenden einen simulierten Controller.

**homee-Node-Profil** · Beim Anlegen eines Bosch-Geräts erscheint nach dem Anhaken unter dem Namen die Profilauswahl. Für vorhandene Geräte öffne **Geräte → Bearbeiten**. Die Auswahl richtet sich nach den markierten HiH-Attributen. Mit Ist- und Solltemperatur kannst du zwischen Raumthermostat (3003) und Heizkörperthermostat (3006) wählen. Automatisch wird bei Ventilöffnung 3006 bevorzugt, sonst 3003. Das bisherige Profil 3004 wird für Bosch nicht mehr verwendet. Luftfeuchte bleibt bei Auswahl im Datenbestand, die Darstellung hängt von homee ab. Die Profilwahl fügt keine Funktionen hinzu.

**Thermostat in homee prüfen** · Über **Geräte → Bearbeiten → Nur Thermostatwerte** wählst du die Ist- und Solltemperatur sowie vorhandene Ventilpositionen aus. Wähle anschließend das Node-Profil und speichere. Die reduzierte Auswahl lässt Luftfeuchte und Textfelder wie den Betriebsmodus lokal verfügbar. Über **Empfohlene Auswahl** kannst du wieder mehr Werte freigeben. Bis zur zweiten Wertänderung ist `last_value` für Messwerte ohne Vorgänger 0. Anschließend wird der vorherige Wert übermittelt.

**HiH-Attribute auswählen** · Unter **Geräte → Bearbeiten** kannst du pro Bosch-Gerät die HiH-Auswahl ändern. Bei Raumklima werden standardmäßig eine Isttemperatur, die Solltemperatur, eine Luftfeuchte, der Betriebsmodus und alle Ventilöffnungen übernommen, sofern vorhanden. Die Raumregelung hat Vorrang vor den Einzelthermostaten. Unter **Weitere Bosch-Werte** bleiben technische Details lokal sichtbar. Der Filter gilt auch für bereits angelegte Geräte und für Live-Meldungen. Beim Update können bisher verwendete Zusatzwerte in homee entfallen. Prüfe deine Automationen und wähle benötigte Werte wieder aus. Die IDs und Instanzen bleiben erhalten. Geräte mit ausschließlich unbekannten Feldern behalten zunächst alle Werte. MQTT Discovery überträgt weiterhin den bisherigen Umfang.

Die Kopplung speichert Zertifikat, privaten Schlüssel und Fingerabdrücke in `data/bosch-IP.json`. Das Systempasswort wird nicht gespeichert. Sichere das Datenverzeichnis vertraulich. Bei ausgewählter Weiterleitung erhält homee oder der MQTT-Broker die Gerätedaten außerhalb der Bosch-Umgebung. Die [Bosch-API und ihre Nutzungsbedingungen](https://github.com/BoschSmartHome/bosch-shc-api-docs#terms-and-conditions) sehen private, nicht kommerzielle Nutzung vor.

### Modbus TCP

1. Klicke auf **＋ Modbus TCP anlegen** und wähle eine SHB-Vorlage oder **Eigene Register**.
2. Prüfe Server-IP, Port, Unit-ID und Abfrageintervall am Gerät. Das **homee-Profil** kannst du unabhängig von der Vorlage ändern. Bei **Automatisch** bestimmen die gewählten Attribute das Profil.
3. Wähle 1 bis 64 Attribute. Die Suche filtert nach Name und Adresse. **Alle** und **Keine** wirken auf die sichtbaren Treffer. Klappe ein Register auf, um Bezeichnung, Typ, Einheit, Messbereich, Schrittweite und Registerdaten zu ändern.
4. **Werte testen** liest die Auswahl direkt vom Gerät, ohne zu speichern oder den Dienst neu zu starten. Prüfe die Ergebnisse an den Registern. Wähle den Übertragungsweg und speichere.

| Vorlage | Unit-ID ab Werk oder Vorschlag | Attribute | homee-Profil |
| --- | ---: | ---: | --- |
| Victron Energy GX-System / Venus OS | 100 | 22 | Energiemanager |
| Victron Energy Solar Charger / MPPT über GX | 226 | 13 | Energiemanager |
| SMA Sunny Boy | 3 | 11 | Energiemanager |
| MENNEKES AMTRON 4You 500 / 4Business 700 | 1 | 31 | Ohne Profil |
| B-Control / TQ EM300 | 247 | 17 | Energiezähler |

Der Manager liest ausschließlich Holding-Register (FC 03) und Input-Register (FC 04) mit Adressen ab 0. Relais und Grenzwerte sind ebenfalls nur lesbar. Unterstützt sind Int16/32/64, UInt16/32/64 und Float32/64. Ganze 64-Bit-Werte außerhalb des sicheren JavaScript-Zahlenbereichs werden verworfen. Der Manager multipliziert den Rohwert mit dem Faktor und addiert den Offset. Aus −45 mit Faktor 0,1 und Offset 0 werden −4,5 °C.

Bei einzelnen fehlenden Messwerten laufen die übrigen Abfragen weiter. Die Diagnose nennt betroffene Register. Bei vollständigem Ausfall gilt das Gerät als unerreichbar. SMA-Fehlwerte werden bei der SMA-Vorlage automatisch ausgelassen.

Die Geräte-ID und die IDs und Instanzen beibehaltener Attribute bleiben beim Bearbeiten erhalten. Beim Typwechsel entsteht eine neue Attribut-ID. Prüfe beim Entfernen, Typwechsel oder Vorlagenwechsel die betroffenen homee-Automationen.

![Modbus-Konfiguration mit Beispieldaten](docs/modbus.png)

### MQTT-Eingang

Über **Module → ＋ MQTT-Eingang anlegen** kannst du bis zu 64 Attribute in einem Gerät zusammenfassen. Die Übergabe an homee wählst du unabhängig vom Eingangsbroker über HiH oder MQTT Discovery.

1. Wähle **Eigene Themen** oder eine der acht Beispielvorlagen. Zur Auswahl stehen Raumklima (JSON), Zigbee2MQTT (Raumklima, Bewegung oder Messsteckdose), Energiezähler (JSON), Tasmota-Energie und Schalter mit einem oder zwei Kanälen.
2. Trage die lokale Broker-IP und den Port ein. Passe das Basisthema an. Die vorgegebenen Status- und Befehlsthemen folgen der Änderung. Einzeln geänderte Themen bleiben bestehen.
3. Wähle dein homee-Profil und öffne die benötigten Attribute. Prüfe Statusthema, JSON-Pfad, Einheit, Faktor, Offset und Messbereich. Für Schalter sind Befehlsthema und Nachricht für Ein und Aus frei einstellbar. Verwende nur Gerätebefehle, keine Zugangsdaten.
4. **Werte testen** wartet bis zu acht Sekunden auf gespeicherte oder neu eintreffende Statusmeldungen. Der Test löst keine Schaltbefehle aus. Bei selten sendenden Geräten löse während des Tests eine Statusmeldung aus.
5. Wähle nicht benötigte Attribute ab und speichere. Ein Typwechsel erzeugt eine neue Attribut-ID. Beim Bearbeiten bleiben die IDs und Instanzen der übrigen Attribute erhalten.

![MQTT-Eingang mit einer beispielhaften Zigbee2MQTT-Messsteckdose](docs/mqtt-input.png)

- Für die Nachricht `{"raum":{"temperatur":21.5}}` auf `haus/kueche/status` wählst du Temperatur, das genannte Statusthema und den JSON-Pfad `raum.temperatur`. Bei einem reinen Zahlenwert bleibt der Pfad leer.
- Für einen Schalter gibst du zum Beispiel `haus/licht/status` und `haus/licht/set` an. Standardmäßig sendet der Manager `ON` oder `OFF` ohne Retain. Die Messsteckdosen-Vorlage verwendet JSON. Erst die Rückmeldung ändert den angezeigten Zustand. Als Status sind auch true/false und 1/0 möglich.
- Für jeden Schaltkanal gilt beim Verbindungsaufbau die aktuelle Rückmeldung. Fehlt sie nach 300 ms, verwendet der Manager den letzten bestätigten Zustand aus dem Datenordner oder beim ersten Start **Aus**. Beim Start geht kein Schaltbefehl an das Gerät. Unbekannte Sensormesswerte bleiben leer.
- Vermeide Rückkopplungen auch zwischen verschiedenen Geräten. Wildcards und die Namensräume `vhih/` und `homeassistant/` sind für Eingänge gesperrt. Der Broker darf keine weiteren Befehle aus den Statusthemen erzeugen.

#### Erreichbarkeit je MQTT-Gerät

Wähle im Geräteeditor unter **Erreichbarkeit** eine der beiden Optionen. Bereits eingerichtete Geräte verwenden automatisch die erste.

| Einstellung | Verhalten |
| --- | --- |
| Verbindung zum Eingangsbroker | Nach erfolgreichem Abonnement wird das Gerät erreichbar. Fehlende Messwerte ändern daran nichts. Ein Verbindungsabbruch meldet es offline. |
| Eigenes MQTT-Thema | Zusätzlich muss eine Online-Meldung des Geräts vorliegen. Beim Wiederverbinden wartet der Manager erneut auf diese Meldung. Verwende möglichst ein vom Broker gespeichertes Thema (Retain). |

Für ein Thema wie `haus/licht/availability` mit `online` und `offline` bleibt der JSON-Pfad leer. Bei einer Nachricht wie `{"device":{"online":true}}` trägst du als Pfad `device.online` und als Werte `true` und `false` ein. Die Großschreibung spielt keine Rolle. Fehlende oder unbekannte Erreichbarkeitsmeldungen gelten im zweiten Modus als offline. **Werte testen** zeigt die Erreichbarkeit getrennt von den Messwerten an.

Die Broker-Verbindung allein bestätigt nur die Verbindung des Managers zum Broker. Für den tatsächlichen Gerätestatus nutze ein eigenes Verfügbarkeitsthema mit einer Offline-Meldung bei Verbindungsverlust.

### Zugangsdaten für den MQTT-Eingang

Nur für einen Eingangsbroker mit Login nötig. Die Datei liegt ausschließlich im Datenordner des Pi. Die Vorlage enthält leere Felder. Ersetze die Beispieladressen durch die Werte im Panel und trage nur die benötigten Schlüssel ein. Das Panel liefert die Datei nicht an den Browser aus.

```bash
# Im Projektordner vhih-manager ausführen
test -e data/modules.json || install -m 600 examples/modules.json data/modules.json
nano data/modules.json
```

Der Eintrag `mqtt:IP:Port` gilt für den Eingangsbroker. Verwende einen eigenen Benutzer mit Rechten nur für die gewählten Themen. Bereits gespeicherte MotionBlinds-Einträge beibehalten. Nach Änderungen den Bridge-Dienst im Panel neu starten.

### Antriebe

**MotionBlinds in der homee-App** · Der Manager verwendet für Rollos das Profil 2004 und das Symbol `nodeicon_shutter`. Bestehende Geräte- und Attribut-IDs bleiben erhalten. Unter **Live-Log → System** zeigen `GET:all` und `GET:Nodes` die über die Verbindung gesendeten MotionBlinds-IDs. Damit lässt sich der Versand prüfen. Die Anzeige in der App bestätigt der Eintrag nicht.

**Akkuspannung im Rollo-Profil** · Unter **MotionBlinds → Bearbeiten → Akkuspannung in HiH** kannst du pro Rollo die Anzeige ändern. Die bisherige Attribut-ID bleibt erhalten. Bestehende Geräte ohne Auswahl verwenden ab Alpha 6.10 die Textanzeige. Das Panel und MQTT verwenden weiterhin den numerischen Spannungswert.

- **Software-Version · Text** (Typ 45) zeigt die Spannung als Text wie `12,34 V` an. Ohne positiven Messwert steht hier ein Strich.
- **Aktueller Verbrauch · V** (Typ 3) überträgt den Zahlenwert mit der Einheit V. Je nach App kann er in Verbrauchsauswertungen auftauchen.
- **Spannung · V** (Typ 195) entspricht dem ursprünglichen Attribut, das manche Rollo-Ansichten ausblenden.

**Fahrzustand** · Attribut 135 meldet 0 für geöffnet, 1 für geschlossen, 2 für gestoppt, 3 für öffnet und 4 für schließt. Nur 0, 1 und 2 sind als Befehle zulässig. Der Manager leitet die Richtung beim Versand aus dem Befehl und der letzten gemessenen Position ab. Ein Positionsreport beendet die Fahranzeige. 0 % entspricht geöffnet und 100 % geschlossen. Zwischenpositionen gelten bei einem abschließenden Report als gestoppt. Ohne Report beendet eine Abfrage am Ziel oder nach 30 Sekunden ohne Positionsänderung die Fahranzeige. Bei externer Bedienung ohne Startmeldung wird der gemeldete Endzustand angezeigt.

**MotionBlinds einrichten**

1. Unter **Module → MotionBlinds → Gateway anlegen** die IPv4-Adresse des Gateways und seinen festen Secretcode eintragen oder den Node-RED-Zugang wählen. Im vorhandenen HTTP-Panel den Code nur im vertrauenswürdigen Heimnetz eingeben.
2. **Geräte abfragen** lädt die Motoren des Gateways. Der Manager versucht, die Position von bis zu sechs Motoren zu lesen. Für die Übernahme muss mindestens einer antworten. Die Abfrage bewegt keinen Motor.
3. Ein oder mehrere Rollos auswählen und jeweils einen eindeutigen Namen vergeben. Die MAC kommt direkt vom Gateway. Schon vorhandene Geräte sind gekennzeichnet. Die Auswahl ist zehn Minuten gültig.
4. Übertragungsweg wählen und **Geräte übernehmen** anklicken. Die ausgewählten Motoren erhalten jeweils eine eigene Geräte-ID. Der Dienst startet einmal neu. Die Anbindung kann danach pro Gerät geändert werden.

**Node-RED · Access Token** · Wähle diesen Zugang für einen fertigen 32-stelligen Hex-Wert aus dem Feld `access_token` des Inject-Knotens. Der Manager sendet ihn direkt an die Gateway-IP, beim Lesen als `AccessToken`, beim Fahren als `accessToken`. Er verwendet UDP 33465 und eine 13-stellige Millisekunden-ID. Falls der Token ungültig wird, muss er erneuert werden. Bei gespeichertem Zugang das Feld leer lassen.

**Schlüssel und Token im Standardmodus** · Verwende den festen Secret Key des Gateways wie in SHB. Der Manager liest das Feld `token` aus `GetDeviceListAck` und berechnet damit den `accessToken` für `ReadDevice` und `WriteDevice`. Ab Alpha 6.3 wird der Secretcode wie in SHB als UTF-8 auf 16 Byte begrenzt und bei Bedarf mit Nullbytes aufgefüllt. Einen fertigen accessToken hier nicht eintragen. Positionsangaben in `currentPosition` oder `position` werden als Zahl oder Zahlen-Text akzeptiert. Eine fehlende Position ist kein Nachweis für einen falschen Schlüssel.

Der Manager speichert den Code erst bei der Übernahme unter `motion:IP` in `data/modules.json`. Bei späteren Abfragen desselben Gateways das Codefeld leer lassen. Ein geänderter Code gilt nach Bestätigung für alle zugehörigen Motoren. Bisherige Einträge aus Alpha 5 bleiben erhalten. Zum Aktualisieren eines eingerichteten Gateways **Bearbeiten** öffnen, den Code eingeben, erneut abfragen und den bisherigen Motor auswählen.

![Geräteauswahl am simulierten MotionBlinds-Gateway](docs/motionblinds.png)

Unterstützt wird der Motortyp `10000000`. Die Bridge muss vom Container über UDP 32100 erreichbar sein. Antworten werden auf UDP 32200 oder im Node-RED-Modus auf UDP 33465 empfangen. Der Manager fragt Position und verfügbare Akkuspannung alle 15 Sekunden ab. Stelle sicher, dass kein zweiter Dienst die Antworten auf diesem Port belegt.

#### UDP-Diagnose

Alpha 6.2 erkennt Motor-IDs mit 12 oder 16 Hexadezimalstellen. Die letzten vier Stellen einer langen Kennung bleiben erhalten. So werden zwei Motoren am selben Gateway getrennt verwaltet. Der Manager bündelt gleichzeitige Geräteabfragen pro Gateway. Das ermöglicht die Zuordnung von Antworten ohne `msgID` auch dann, wenn mehrere Rollos gleichzeitig abgefragt werden. Die Positionsabfragen bleiben pro Motor getrennt.

Im Standardmodus sendet der Manager von seinem lokalen UDP-Port 32200 an Port 32100 des Gateways. Der Standardmodus verwendet eine 17-stellige Nachrichten-ID im Format `YYYYMMDDhhmmssSSS` und zeigt den Empfangsport in der Motorliste an. Auf Port 32101 sind zusätzlich direkte Antworten möglich, wenn kein anderer Dienst den Port belegt. Bei einem Konflikt versucht der Manager dort nur Multicast. Siehe [MotionBlinds API, Seite 26](https://loxone-website-prod.nbg1.your-objectstorage.com/uploads/sites/9/2021/08/Motion-Blind-API.pdf#page=26). Ab Alpha 6.1 reserviert er den jeweiligen lokalen Antwortport exklusiv und hört zusätzlich auf Multicast 238.0.0.18 an Port 32101, sofern verfügbar. Leseantworten ohne Nachrichten-ID werden nur bei eindeutiger Zuordnung zum Gateway und zur Anfrage akzeptiert. Bei abweichender 17-stelliger ID kann der Manager eine gültige Positionsmeldung vom Gateway-Port 32100 auf dem eigenen Antwortport übernehmen, wenn genau eine Leseanfrage für diesen Motor offen ist. Eine passende Antwort hat für 250 ms Vorrang. Der Manager verarbeitet außerdem Positionsmeldungen auf UDP 32101 für bekannte Motoren anhand der Gateway-IP und der Motor-MAC. Eine passende Antwort `WriteDeviceAck` oder `DeviceWriteAck` bestätigt den Befehl. Die gemessene Position kommt aus dem separaten `Report` oder einer Leseantwort. Der Report darf eine eigene Nachrichten-ID haben. Bei fehlender eindeutiger Fahrbestätigung zeigt das Panel „Gesendet · Bestätigung fehlt“ an. Der Manager wiederholt die Fahrt nicht automatisch. Die gemessene Position wird unabhängig davon aktualisiert.

Bei parallel laufendem SHB oder Node-RED auf dem Pi prüfen, welche Dienste denselben Netzwerkbereich verwenden.

```bash
sudo docker inspect -f '{{.Name}}  {{.HostConfig.NetworkMode}}' $(sudo docker ps -q)
sudo ss -lunp | grep -E ':(32101|32200|33465)([[:space:]]|$)'
```

Der zweite Befehl zeigt die Sockets im Netzwerkbereich des Hosts. Bei `host` teilen sich Container die Ports mit dem Pi. Der Manager mit eigener Macvlan-IP nutzt einen getrennten Netzwerkbereich. Im DHCP-Modus teilt sich der Manager diesen mit dem DHCP-Container. Ein belegter Port im Host allein beweist dann keinen Konflikt. Das Panel unterscheidet einen belegten Antwortport von einer Zeitüberschreitung und einer abweichenden Nachrichten-ID.

### VELUX ACTIVE einrichten

Die experimentelle Cloud-Anbindung unterstützt Rollläden und Dachfenster des Typs `NXO`. Die Suche löst keine Fahrt aus. Ein VELUX-Konto pro Manager wird unterstützt.

1. Halte die E-Mail-Adresse und das Passwort deines VELUX-Kontos bereit. Die gemeinsamen App-Werte `client_id` und `client_secret` sind in [velux-defaults.mjs](src/modules/velux-defaults.mjs) enthalten. Sie stammen aus [ha-velux-active](https://github.com/Niek/ha-velux-active) und gehören zur inoffiziellen Community-Anbindung. VELUX kann diesen Zugang ändern oder abschalten.
2. Öffne das Panel über eine geschützte Verbindung. Bei HTTP zum Beispiel auf deinem Rechner mit `ssh -L 18100:127.0.0.1:8100 BENUTZER@PI-IP` im Host-Modus einen Tunnel aufbauen und im Browser `http://127.0.0.1:18100/` aufrufen. Das normale HTTP-Panel verschlüsselt die Eingaben auf dem Weg zum Pi nicht.
3. Unter **Module → VELUX ACTIVE → Antriebe anlegen** E-Mail und Passwort eingeben und **Geräte abrufen** wählen. Nach erfolgreicher Suche mit gefundenen Motoren speichert der Manager die Client-Zuordnung und den persönlichen Refresh-Token in `data/velux.json` mit Dateimodus 600. E-Mail und Passwort werden nicht in die Konfiguration geschrieben. Für spätere Abfragen beide Felder leer lassen.
4. Haus, Motor und Position prüfen. Gewünschte Rollläden markieren, Namen anpassen und den Übertragungsweg wählen. Pro Auswahl ist ein Übertragungsweg möglich. Für verschiedene Wege die Auswahl in getrennten Schritten übernehmen. Bereits angelegte Motoren sind gesperrt. Die letzte Abfrage bleibt zehn Minuten gültig.
5. Die Position wird regulär alle 60 Sekunden gelesen. Nach einem Befehl folgt eine zusätzliche Abfrage nach acht Sekunden. Die Suche und die Steuerung wurden mit einer simulierten Cloud getestet.

**Eigene App-Daten (optional)** — Eine bestehende `data/velux.json` funktioniert weiter. Für eine neue Anmeldung hat `data/velux-client.json` mit `client_id`, `client_secret` und optional `sign_key_id` Vorrang. Ein gespeicherter Refresh-Token bleibt an seinen bisherigen Client gebunden. Bei fehlerhafter eigener Datei erscheint eine Fehlermeldung. Halte den gesamten Ordner `data/` und seine Sicherungen privat.

#### Dachfenster mit dem Gateway koppeln (Beta)

Die Beta-Kennzeichnung gilt für die VELUX-Fenstersteuerung. Das Panel zeigt sie bei der Kopplung, in der Geräteauswahl und an jedem eingerichteten Fenster. Rollläden behalten ihre bisherigen Bedienelemente.

Der Manager erkennt Fenster über `velux_type=window`. Fehlt der Produkttyp, prüfe die Zuordnung und wähle bei Bedarf **Dachfenster**. Die Auswahl erfolgt unter **Antriebe anlegen** auch dann, wenn das Fenster in Alpha 7.0 schon als Rollladen gespeichert wurde.

1. Geräte abrufen. Für jedes betroffene Gateway die lokale IPv4-Adresse des VELUX-Gateways eintragen. Der Pi muss es im Heimnetz auf TCP 25050 erreichen. Keine Portweiterleitung ins Internet einrichten.
2. **Kopplung starten** anklicken. Erst wenn die LED grün blinkt, die Konfigurationstaste kurz drücken. Innerhalb von 90 Sekunden **Taste gedrückt · Kopplung abschließen** wählen. Bei mehreren Gateways nacheinander vorgehen.
3. Das Fenster auswählen und übernehmen. Bei einem vorhandenen Eintrag bleiben ID, Name und Übertragungsweg erhalten. Die Kopplung selbst bewegt keine Antriebe. Die lokale Datei `data/velux-windows.json` und Sicherungen vertraulich behandeln.
4. Eine erste Fahrt nur unter Aufsicht und mit freiem Fahrweg testen. Fensterbefehle laufen über die Cloud, ohne den Regenschutz zu übersteuern. **Position halten** verwendet die letzte abgefragte Position und kann verzögert reagieren. Zum direkten Stoppen den VELUX-Bedientaster verwenden.

Die Implementierung orientiert sich am [Kopplungsablauf von ha-velux-active](https://github.com/Niek/ha-velux-active#pairing-with-your-gateway). Mit simuliertem Gateway getestet. Die tatsächliche Kompatibilität mit der installierten Firmware muss vor Ort geprüft werden.

Bei beiden Antrieben steht 0 % für offen und 100 % für geschlossen. Unter **Geräte** das Gerät aufklappen. Neben Auf und Ab gibt es einen Positionsregler. MotionBlinds sendet einen Stoppbefehl. Bei VELUX setzt **Position halten** die zuletzt abgefragte Position als neues Ziel. Das ist kein sofortiger Motorstopp. Die Anzeige folgt der nächsten Statusmeldung. Über MQTT Discovery meldet der Manager Antriebe als `cover`. Die Darstellung und Steuerung im homee-Core ist noch nicht bestätigt. Teste zunächst unter Aufsicht mit freiem Fahrweg.

### Shelly hinzufügen und bearbeiten

1. **Module → Shelly anlegen → Shellys suchen** öffnet die Suche im lokalen Netz. Wähle einen Treffer aus. Falls Multicast im Netzwerk oder Container nicht ankommt, trage die private IPv4-Adresse ein und klicke auf **IP prüfen**. Auch eine manuelle Anlage ohne Prüfung ist möglich.
2. Gib dem Gerät einen eindeutigen Namen. Die Prüfung übernimmt alle Schaltkanäle gemeinsam. Bei manueller Anlage trägst du sie mit Kommas getrennt ein, etwa `0, 1`. Die Zählung beginnt bei 0. Die Prüfung liest den Schaltzustand und die verfügbaren Messwerte. Bezug und Einspeisung werden aus dem Vorzeichen der Leistung berechnet. Verbrauch und Erzeugung sind separate Energiezähler. Wähle nur die Messwerte aus, die du brauchst.
3. Im Parallelbetrieb stehen **Nur lokal**, **homee in homee** und **MQTT Discovery** zur Wahl. Aktiviere bei MQTT auf Wunsch die Steuerung. Andere Betriebsarten begrenzen die Auswahl entsprechend. **Anlegen und Dienst starten** speichert das Gerät.
4. Unter **Module** siehst du die Erreichbarkeit. **Bearbeiten** erhält die Manager-ID, auch wenn du die IP änderst. Der ursprüngliche Kanal bleibt für die bestehende Zuordnung erforderlich. Damit wirken vorhandene Befehle künftig auf den neuen Anschluss. Die IDs verbleibender Messwerte bleiben gleich. Reserviere die IP des Shellys im Router, damit sie beim nächsten Start demselben Gerät gehört.

Unter **Geräte** den Shelly aufklappen, um jeden Ausgang einzeln zu schalten. HiH erhält einen gemeinsamen Node. Bei einem neuen Gerät mit den Kanälen 0 und 1 haben beide Schalter den Attributtyp 1 mit den Instanzen 0 und 1. Gleichartige Messwerte erhalten ebenfalls eigene Instanzen. MQTT Discovery verwendet eine gemeinsame Gerätekennung und je Ausgang ein eigenes Befehlsthema. Welche Komponenten homee darstellt, hängt vom Core ab.

**Bestehende Einträge aus Alpha 3** bleiben beim Update zunächst unverändert. Unter **Module → Bearbeiten** den Eintrag öffnen, dessen Manager-ID erhalten bleiben soll. Mit **IP prüfen** alle Kanäle erkennen lassen und die Messwerte kontrollieren. Bei mehreren Einträgen mit derselben IP wird vor dem Zusammenführen nachgefragt. Die übrigen Einträge und deren MQTT-Anmeldungen entfallen. Der gewählte Übertragungsweg und die Steuerfreigabe gelten für alle Ausgänge. Die bisherige Instanz 0 bleibt am ursprünglichen Kanal. Prüfe anschließend in homee die betroffenen Geräte und Homeegramme. Der Manager kann deren interne Zuordnungen nicht übertragen.

**Pausieren** behält die Zuordnung und eine bestehende MQTT-Anmeldung bei. Der Manager sendet für das Gerät keine neuen Werte und führt keine Befehle aus. In homee kann der letzte Zustand sichtbar bleiben. **Aktivieren** nimmt die Abfrage wieder auf.

![Shelly im Manager mit simulierten Kanaldaten](docs/shelly.png)

## MQTT-Verhalten und Grenzen

Der Manager verwendet das Geräteformat von Home Assistant MQTT Discovery nach dem Vorbild des SHB-Servers. [homee Core 2.42.0](https://community.hom.ee/t/homee-2-42-0-ist-da/50923) führte die Funktion ein. Bei Problemen mit der Statusanzeige beachte auch die [Korrekturen in Core 2.42.3](https://community.hom.ee/t/release-notes-homee-core-2-42-3/51096).

- Die Auswahl gilt je Gerät. Anmeldung und Status sind unabhängig von der Steuerfreigabe. Ein reines Anzeigegerät verarbeitet keine MQTT-Befehle, auch falls ein Client ein Bedienelement anzeigt.
- Unterstützt sind JSON-Lichter, Schalter, Antriebe, Bewegung, Helligkeit, Temperatur, Luftfeuchte, Batterie, Spannung, Leistung und Energie. Tastenereignisse, Drehregler und Identifikation werden nicht exportiert. Bei gemischten Geräten werden nur unterstützte Funktionen gemeldet. Die tatsächliche Darstellung der Komponenten ist vom homee-Core abhängig.
- Für MQTT-Eingänge teilt der Manager die Erreichbarkeit über `vhih/<UID>/availability` und `vhih/<UID>/<ID>/availability` mit. Der Broker speichert beide Meldungen. Bei Verbindungsverlust meldet der Broker den Manager per MQTT Last Will als offline. Nach der Anmeldung und bei erneutem Verbinden sendet der Manager den aktuellen Zustand und wiederholt ihn nach zwei Sekunden.
- Discovery wird dauerhaft unter `homeassistant/device/vhih_<UID>_<ID>/config` veröffentlicht. Status unter `vhih/<UID>/<ID>/state` ist nicht dauerhaft und wird bei Änderungen und regelmäßig erneut gesendet. Befehle gehen an `vhih/<UID>/<ID>/set`. UID und Geräte-ID müssen stabil bleiben. Der Manager verwendet einen eigenen Namensraum neben SHB.
- Abwählen oder Wechsel der Anbindung löscht die betreffenden gespeicherten Discovery-Meldungen. Der alte Broker muss dafür erreichbar sein. Eine Abschaltung des Containers allein hebt die Freigabe nicht auf. Offline-Geräte senden keine neuen Werte. Der letzte Zustand kann in homee sichtbar bleiben.
- **Ein Wechsel zwischen HiH und MQTT migriert keine homee-internen IDs oder Automationen.** Vorhandene HiH-Geräte bleiben in homee. Dieselben Geräte nicht zusätzlich über SHB, eine parallele Hue-Bridge oder MQTT freigeben, wenn Duplikate vermieden werden sollen.

## Netzwerk für HiH und Parallelbetrieb

Bei der Erstinstallation `bash install.sh` ohne `--mqtt` verwenden. Der Installer prüft TCP 7681 und UDP 15263. Bei Konflikten versucht er über Ethernet Macvlan mit DHCP. Die MAC im Router reservieren. Panel und Kopplung über die angezeigte Container-IP aufrufen. Bei einer frischen Installation lautet die Kennung `VHIHMANAGER`. Benutzer `homee`, Passwort im Feld `homee` von `data/access.json`. Ein Wechsel zu HiH im Panel erfordert freie Ports. Für den Wechsel auf eine separate IP gibt es `bash install.sh --macvlan`.

## Daten und Betrieb

Nur in einem zugriffsbeschränkten Heimnetz verwenden. Das Panel verwendet HTTP Basic über HTTP. Die MQTT-Discovery-Ausgabe ist in dieser Alpha für einen lokalen Broker ohne TLS und ohne Benutzeranmeldung ausgelegt. Wer auf die freigegebenen Themen schreiben darf, kann Geräte steuern. Keine Portweiterleitung ins Internet einrichten.

- Eigener Compose-Projektname `vhih-manager`, eigenes `./data` und eigene `.env`. Die Sicherung unter Diagnose enthält nur die Hue-Zuordnungen.
- Für eine vollständige Sicherung den Manager anhalten und `data/` sowie `.env` privat sichern. Keine zwei Instanzen mit derselben UID oder MAC betreiben.
- Für Tests mit den Daten der Standalone-Hue-Bridge nur eine vollständige private Kopie des gestoppten Dienstes verwenden. Die bisherige Kennung `HUEBRIDGE`, Identität, Schlüssel und `HUEBRIDGE-22.json` werden weiter gelesen. Für eine frische parallele Testinstallation ein leeres Datenverzeichnis nutzen. Das alte hihmodul-Format `ids.json` und `nodes.json` wird nicht importiert.
- Status und Log im Projektordner mit `docker compose ps` und `docker compose logs --tail 100 -f bridge` prüfen.

## Entwicklung

Für die lokale Entwicklung OpenSSL und Node.js 22 oder 24 installieren und `npm ci --ignore-scripts` ausführen. Im Docker-Image werden nur Laufzeitabhängigkeiten installiert. Für den lokalen Erststart ohne HiH `MANAGER_LOCAL=1 PANEL_BIND=127.0.0.1 npm start` verwenden. Alle Screenshots zeigen Testdaten.

[Mobile Ansicht](docs/mobile.png)
