#!/bin/bash

# =========================================================
# 1. Configurazione Parametri & Costanti
# =========================================================
TIMEOUT=15
DEFAULT_CHOICE="1"

# Indirizzo della Web App Unraid (Proxmox Control Center)
WEBAPP_HOST="192.168.1.XXX"   # <-- Inserisci qui l'IP del tuo server Unraid
WEBAPP_PORT="3000"

# VM IDs
VM_STABLE=100
VM_GAMING=105

# Slot Hardware
SLOT_GPU="hostpci0"
SLOT_USB_STABLE="usb0"    # Slot USB per VM 100
SLOT_USB_GAMING="usb0"    # Slot USB per VM 105

# Ripartizione Core CPU
CORES_STABLE_HEAVY=16
CORES_STABLE_LIGHT=4
CORES_GAMING=12

# Ripartizione RAM (in MiB)
RAM_STABLE_HEAVY=55296
RAM_STABLE_LIGHT=8192
RAM_GAMING=47104

# Hardware GPU, Display e USB Bluetooth
GPU_CONFIG="mapping=NVIDIA,pcie=1,x-vga=1,romfile=RTX5070Ti.rom"
USB_BT_CONFIG="mapping=Bluetooth"
VGA_VIRTUAL="virtio"

# Flag per gestire il countdown solo al primo avvio
FIRST_RUN=1

# Ripristina sempre il cursore in caso di interruzione (Ctrl+C)
trap 'tput cnorm 2>/dev/null || true; echo ""; exit 1' INT TERM

# ==========================================================
# 2. Funzioni di Configurazione e Avvio
# ==========================================================

spegni_tutte_le_vm() {
    echo "=========================================="
    echo "  Controllo VM attive in corso..."
    echo "=========================================="

    RUNNING_VMS=$(qm list | awk '$3 == "running" {print $1}')

    if [ -z "$RUNNING_VMS" ]; then
        echo "Nessuna macchina virtuale attiva al momento."
    else
        for vmid in $RUNNING_VMS; do
            NAME=$(qm config "$vmid" | awk '/^name:/ {print $2}')
            echo "-> Invio segnale soft-off (ACPI) a VM $vmid (${NAME:-SenzaNome})..."
            qm shutdown "$vmid"
            
            echo -n "-> Attesa rilascio risorse (HugePages e GPU) da parte della VM $vmid "
            
            # Inizializzazione contatore timeout
            TIMEOUT_COUNT=0
            MAX_TIMEOUT=60
            
            # Polling loop: attende finché lo stato non diventa 'stopped'
            while [ "$(qm status "$vmid" | awk '{print $2}')" != "stopped" ]; do
                sleep 1
                echo -n "."
                TIMEOUT_COUNT=$((TIMEOUT_COUNT + 1))
                
                if [ "$TIMEOUT_COUNT" -ge "$MAX_TIMEOUT" ]; then
                    echo -e "\n[!] Timeout di $MAX_TIMEOUT secondi superato. Il Guest non risponde all'ACPI."
                    echo "-> Esecuzione arresto forzato (qm stop)..."
                    qm stop "$vmid"
                    # Pausa extra per permettere al kernel di uccidere il processo QEMU
                    sleep 3
                    break
                fi
            done
            echo " [Spegnimento Completato]"
        done
        # Pausa di assestamento per permettere al driver vfio-pci di ripulire i registri
        echo "-> Pausa di assestamento driver PCI (3s)..."
        sleep 3
    fi
    echo ""
}

rimuovi_hardware() {
    local vmid=$1
    local slot=$2
    qm set "$vmid" -delete "$slot" >/dev/null 2>&1 || true
}

avvia_solo_stable() {
    echo ">> Rilascio GPU e Dongle Bluetooth da VM $VM_GAMING..."
    rimuovi_hardware "$VM_GAMING" "$SLOT_GPU"
    rimuovi_hardware "$VM_GAMING" "$SLOT_USB_GAMING"

    echo ">> Configurazione VM $VM_STABLE (GPU + BT + ${CORES_STABLE_HEAVY} Core + ${RAM_STABLE_HEAVY} MiB RAM)..."
    qm set "$VM_STABLE" \
        -cores "$CORES_STABLE_HEAVY" \
        -memory "$RAM_STABLE_HEAVY" \
        -"${SLOT_GPU}" "$GPU_CONFIG" \
        -"${SLOT_USB_STABLE}" "$USB_BT_CONFIG" \
        -vga none

    echo ">> Avvio della sola VM Stable ($VM_STABLE)..."
    qm start "$VM_STABLE"
}

avvia_dual_vm() {
    echo ">> Rilascio GPU e Dongle Bluetooth da VM $VM_STABLE..."
    rimuovi_hardware "$VM_STABLE" "$SLOT_GPU"
    rimuovi_hardware "$VM_STABLE" "$SLOT_USB_STABLE"

    echo ">> Configurazione VM $VM_STABLE (${CORES_STABLE_LIGHT} Core, ${RAM_STABLE_LIGHT} MiB RAM, $VGA_VIRTUAL)..."
    qm set "$VM_STABLE" \
        -cores "$CORES_STABLE_LIGHT" \
        -memory "$RAM_STABLE_LIGHT" \
        -vga "$VGA_VIRTUAL"

    echo ">> Configurazione VM $VM_GAMING (GPU + BT + ${CORES_GAMING} Core + ${RAM_GAMING} MiB RAM)..."
    qm set "$VM_GAMING" \
        -cores "$CORES_GAMING" \
        -memory "$RAM_GAMING" \
        -"${SLOT_GPU}" "$GPU_CONFIG" \
        -"${SLOT_USB_GAMING}" "$USB_BT_CONFIG" \
        -vga none

    echo ">> Avvio VM Stable ($VM_STABLE)..."
    qm start "$VM_STABLE"

    echo ">> Attesa di 4 secondi per assestamento bus PCIe e driver VFIO..."
    sleep 4

    echo ">> Avvio VM Gaming ($VM_GAMING)..."
    qm start "$VM_GAMING"
}

avvia_gui_host() {
    echo ">> Avvio della GUI Linux sull'host..."
    systemctl start lightdm
}

# ==========================================================
# 3. Verifica Profilo Remoto (State-Pull dalla Web App)
# ==========================================================

controlla_profilo_remoto() {
    local endpoint="http://${WEBAPP_HOST}:${WEBAPP_PORT}/api/proxmox/boot-profile?consume=true"
    echo ">> Interrogazione Web App (${endpoint}) per profili prenotati..."
    
    # Tentativo rapido di interrogazione (max 3 secondi)
    local risposta
    risposta=$(curl -s -m 3 --connect-timeout 2 "$endpoint" 2>/dev/null || true)
    
    if [ -n "$risposta" ]; then
        # Estrai il profilo (usa jq se presente, altrimenti grep/sed)
        local prof
        if command -v jq >/dev/null 2>&1; then
            prof=$(echo "$risposta" | jq -r '.profile // empty')
        else
            prof=$(echo "$risposta" | grep -o '"profile":"[^"]*"' | cut -d'"' -f4)
        fi

        if [[ "$prof" =~ ^[1-5]$ ]]; then
            echo "=========================================================="
            echo ">> TROVATO PROFILO PRENOTATO DA REMOTO: OPZIONE $prof"
            echo "=========================================================="
            sleep 1
            case "$prof" in
                1) avvia_solo_stable; exit 0 ;;
                2) avvia_dual_vm; exit 0 ;;
                3) avvia_gui_host; exit 0 ;;
                4) echo ">> Shell Proxmox CLI richiesta da remoto."; exit 0 ;;
                5) spegni_tutte_le_vm; exit 0 ;;
            esac
        fi
    fi
    echo ">> Nessun profilo remoto prenotato (o Web App non raggiungibile). Proseguo con menu locale."
    echo ""
}

# Al primo avvio, controlla se c'è un profilo remoto
if [ "$FIRST_RUN" -eq 1 ]; then
    controlla_profilo_remoto
fi

# ==========================================================
# 4. Ciclo Principale del Menu Interattivo
# ==========================================================

while true; do
    clear
    echo "=========================================================="
    echo "               PROXMOX SYSTEM BOOT MENU                   "
    echo "=========================================================="
    echo " 1) Windows Stable (Solo VM $VM_STABLE - GPU + BT + 16 Core + 54GB RAM) [DEFAULT]"
    echo " 2) Windows Stable e Gaming (VM $VM_STABLE 4 Core/8GB + VM $VM_GAMING GPU/BT/12 Core/46GB)"
    echo " 3) Desktop Linux Host (GUI -> Monitor 1)"
    echo " 4) Solo Shell Proxmox CLI (Nessuna VM / Nessuna GUI)"
    echo " 5) Spegni tutte le VM attive"
    echo "=========================================================="
    echo ""

    # Svuota buffer residui
    while read -r -t 0.1 -n 1 discard; do : ; done

    choice=""

    if [ "$FIRST_RUN" -eq 1 ]; then
        # Modalità primo avvio con timer
        tput civis 2>/dev/null || true

        for (( i=TIMEOUT; i>0; i-- )); do
            printf "\rSeleziona opzione (1-5) [Avvio default tra %2d s]: " "$i"
            if read -s -t 1 -n 1 key; then
                if [[ "$key" =~ ^[1-5]$ ]]; then
                    choice="$key"
                    break
                fi
            fi
        done

        tput cnorm 2>/dev/null || true

        # Se il tempo scade, avvia il default ed esce dal ciclo
        if [ -z "$choice" ]; then
            choice="$DEFAULT_CHOICE"
            echo -e "\n\nTempo scaduto! Avvio opzione predefinita ($DEFAULT_CHOICE)..."
            avvia_solo_stable
            exit 0
        else
            echo -e "\n\nOpzione selezionata: $choice"
        fi
        
        FIRST_RUN=0
    else
        # Modalità successiva: attesa input manuale
        read -rp "Seleziona un'opzione (1-5): " choice
    fi

    echo ""

    # ==========================================================
    # 5. Routing delle Azioni
    # ==========================================================

    case "$choice" in
        1)
            avvia_solo_stable
            read -rp "Premi INVIO per tornare al menu..."
            ;;
        2)
            avvia_dual_vm
            read -rp "Premi INVIO per tornare al menu..."
            ;;
        3)
            avvia_gui_host
            read -rp "Premi INVIO per tornare al menu..."
            ;;
        4)
            echo "Accesso alla shell Proxmox CLI concesso."
            exit 0
            ;;
        5)
            spegni_tutte_le_vm
            read -rp "Premi INVIO per tornare al menu..."
            ;;
        *)
            echo "Opzione non valida."
            sleep 1
            ;;
    esac
done