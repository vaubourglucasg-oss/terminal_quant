import os
import re
import json
import math
import time
import asyncio
from pathlib import Path

import pandas as pd
import yfinance as yf
from fastapi import APIRouter, Request, HTTPException, Depends
from fastapi.responses import HTMLResponse, StreamingResponse, FileResponse, RedirectResponse, JSONResponse
from fastapi.templating import Jinja2Templates

from app.engine.fetcher import (analyser_tendances_macro, charger_lot_du_cache, charger_du_cache,
                                charger_tout_le_cache, lire_watchlists_utilisateur,
                                modifier_watchlist_utilisateur,
                                lire_meta, ecrire_meta, json_safe, normaliser_hypotheses, vider_cache,
                                cle_hypotheses)
from app.engine.scoring import calculer_scores, normaliser_reglages
from app.engine.journal import journaliser_scan
from app.engine.graphiques import obtenir_donnees_graphique, PERIODES_VALIDES, LABELS_PERIODES
from app.api.auth_routes import require_admin, get_current_user
from app.engine.sentiment import analyser_actualites
from app.engine.auth import obtenir_preferences, sauvegarder_preferences, a_acces_pro

router = APIRouter()
BASE_DIR = Path(__file__).resolve().parent.parent.parent
TEMPLATES_DIR = BASE_DIR / "app" / "templates"
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
SANS_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate"}
_CATALOG_CACHE = {"ts": 0.0, "items": []}
_MACRO_CACHE = {"ts": 0.0, "items": []}


def lire_reglages(brut):
    brut = brut if isinstance(brut, dict) else {}
    return {"score": normaliser_reglages(brut), "hyp": normaliser_hypotheses(brut.get("hyp")),
            "exclure_fin": brut.get("exclure_fin") is True}


RE_TICKER = re.compile(r"^[A-Za-z0-9.\-&^=]{1,20}$")

SECTEURS = ["Technology", "Healthcare", "Financial Services", "Consumer Cyclical", "Consumer Defensive",
            "Industrials", "Energy", "Basic Materials", "Utilities", "Real Estate", "Communication Services"]

REGIONS = {
    "Amérique du Nord": ["SP 500", "NASDAQ 100", "Dow Jones", "TSX 60"],
    "Europe": ["CAC 40", "DAX 40", "Euro Stoxx 50", "FTSE 100", "Ibex 35", "FTSE MIB", "AEX Pays-Bas",
               "BEL 20", "SMI Suisse", "OMXS30"],
    "Asie et marchés émergents": ["Nikkei 225", "Hang Seng", "CSI 300", "ASX 200", "Nifty 50", "Bovespa"],
}

TICKERS_PAR_INDICE = {
    "CAC 40": ["AC.PA", "AI.PA", "AIR.PA", "MT.PA", "CS.PA", "BNP.PA", "EN.PA", "BVI.PA", "CAP.PA", "CA.PA", "ACA.PA", "BN.PA", "DSY.PA", "FGR.PA", "ENGI.PA", "EL.PA", "ERF.PA", "ENX.PA", "RMS.PA", "KER.PA", "OR.PA", "LR.PA", "MC.PA", "ML.PA", "ORA.PA", "RI.PA", "PUB.PA", "RNO.PA", "SAF.PA", "SGO.PA", "SAN.PA", "SU.PA", "GLE.PA", "STLAM.PA", "STMPA.PA", "HO.PA", "TTE.PA", "URW.PA", "VIE.PA", "DG.PA"],
    "NASDAQ 100": ["AAPL", "ABNB", "ADBE", "ADI", "ADP", "ADSK", "AEP", "ALAB", "ALNY", "AMAT", "AMD", "AMGN", "AMZN", "APP", "ARM", "ASML", "AVGO", "AXON", "BKR", "BKNG", "CCEP", "CDNS", "CEG", "CMCSA", "COST", "CPRT", "CRWD", "CRWV", "CSCO", "CSX", "CTAS", "DASH", "DDOG", "DXCM", "EXC", "FANG", "FAST", "FER", "FTNT", "GEHC", "GILD", "GOOG", "GOOGL", "HON", "IDXX", "INTC", "INTU", "ISRG", "KDP", "KLAC", "LIN", "LITE", "LRCX", "MAR", "MCHP", "MDLZ", "MELI", "META", "MNST", "MPWR", "MRNA", "MRVL", "MSFT", "MSTR", "MU", "NBIS", "NFLX", "NVDA", "NXPI", "ODFL", "ORLY", "PANW", "PAYX", "PCAR", "PDD", "PEP", "PLTR", "PYPL", "QCOM", "REGN", "RKLB", "ROP", "ROST", "SBUX", "SHOP", "SNDK", "SNPS", "SPCX", "STX", "TER", "TMUS", "TRI", "TSLA", "TTWO", "TXN", "VRTX", "WDAY", "WDC", "WMT"],
    "Dow Jones": ["AAPL", "AMGN", "AMZN", "AXP", "BA", "CAT", "CRM", "CSCO", "CVX", "DIS", "GOOGL", "GS", "HD", "HON", "IBM", "JNJ", "JPM", "KO", "MCD", "MMM", "MRK", "MSFT", "NKE", "NVDA", "PG", "SHW", "TRV", "UNH", "V", "WMT"],
    "TSX 60": ["AEM.TO", "AIF.TO", "ATD.TO", "BAM.TO", "BCE.TO", "BMO.TO", "BNS.TO", "BN.TO", "CAE.TO", "CCO.TO", "CCL-B.TO", "CG.TO", "CM.TO", "CNR.TO", "CNQ.TO", "CP.TO", "CPK.TO", "CSU.TO", "CVE.TO", "DOL.TO", "EMR.TO", "ENB.TO", "EQX.TO", "FM.TO", "FNV.TO", "FSV.TO", "GIB-A.TO", "GIL.TO", "H.TO", "IMO.TO", "IPL.TO", "K.TO", "KEY.TO", "L.TO", "MAG.TO", "MG.TO", "MFC.TO", "MRU.TO", "NA.TO", "NTR.TO", "OTEX.TO", "PAAS.TO", "PPL.TO", "POW.TO", "QSR.TO", "RCI-B.TO", "RY.TO", "SAP.TO", "SHOP.TO", "SJR-B.TO", "SLF.TO", "STN.TO", "SU.TO", "T.TO", "TD.TO", "TECK-B.TO", "TFII.TO", "TOU.TO", "TRP.TO", "WCN.TO", "WPM.TO"],
    "DAX 40": ["1COV.DE", "ADS.DE", "AIR.DE", "ALV.DE", "BAS.DE", "BAYN.DE", "BEI.DE", "BMW.DE", "BNR.DE", "CBK.DE", "CON.DE", "DB1.DE", "DBK.DE", "DHL.DE", "DTG.DE", "DTE.DE", "ENR.DE", "EOAN.DE", "FRE.DE", "HEI.DE", "HEN3.DE", "HNR1.DE", "HOT.DE", "IFX.DE", "MBG.DE", "MRK.DE", "MTX.DE", "MUV2.DE", "PUM.DE", "QIA.DE", "RHM.DE", "RWE.DE", "SAP.DE", "SHL.DE", "SIE.DE", "SRT3.DE", "SY1.DE", "VNA.DE", "VOW3.DE", "ZAL.DE"],
    "Euro Stoxx 50": ["ADS.DE", "AD.AS", "ADYEN.AS", "AIR.PA", "ALV.DE", "AME.PA", "ASML.AS", "BAS.DE", "BAYN.DE", "BBVA.MC", "BMW.DE", "BN.PA", "BNP.PA", "CS.PA", "DB1.DE", "DBK.DE", "DHL.DE", "DTE.DE", "EL.PA", "ENEL.MI", "ENGI.PA", "ENI.MI", "EOAN.DE", "HEI.DE", "IBE.MC", "IFX.DE", "INGA.AS", "ISP.MI", "ITX.MC", "KER.PA", "KNEBV.HE", "MC.PA", "MBG.DE", "MUV2.DE", "NOKIA.HE", "OR.PA", "PRX.AS", "RACE.MI", "RHM.DE", "RMS.PA", "SAF.PA", "SAN.MC", "SAN.PA", "SAP.DE", "SIE.DE", "STLAM.PA", "SU.PA", "TTE.PA", "UCG.MI", "VIE.PA", "VNA.DE"],
    "FTSE 100": ["AAL.L", "ABF.L", "ADM.L", "AHT.L", "ANTO.L", "AUTO.L", "AV.L", "AZN.L", "BA.L", "BARC.L", "BATS.L", "BDEV.L", "BKG.L", "BME.L", "BP.L", "BRBY.L", "BT-A.L", "CCH.L", "CPG.L", "CRDA.L", "DCC.L", "DGE.L", "DPH.L", "EDV.L", "EXPN.L", "EZJ.L", "FCIT.L", "FRAS.L", "FRES.L", "GLEN.L", "GSK.L", "HIK.L", "HLMA.L", "HLN.L", "HSBA.L", "HSV.L", "IAG.L", "IHG.L", "III.L", "IMB.L", "INF.L", "ITH.L", "ITV.L", "JD.L", "KGF.L", "LAND.L", "LGEN.L", "LLOY.L", "LSEG.L", "MEL.L", "MKS.L", "MNDI.L", "MNG.L", "NG.L", "NWG.L", "NXT.L", "OCDO.L", "PHNX.L", "PRU.L", "PSON.L", "REL.L", "RIO.L", "RKT.L", "RMV.L", "RR.L", "RS1.L", "RTO.L", "SBRY.L", "SGE.L", "SGRO.L", "SHEL.L", "SMIN.L", "SN.L", "SPX.L", "SSE.L", "STAN.L", "STJ.L", "SVT.L", "TSCO.L", "TW.L", "ULVR.L", "UTG.L", "UU.L", "VOD.L", "WEIR.L", "WISE.L", "WPP.L", "WTB.L"],
    "FTSE MIB": ["A2A.MI", "AMP.MI", "AZM.MI", "BAMI.MI", "BMED.MI", "BPE.MI", "BZU.MI", "CPR.MI", "DIA.MI", "ENEL.MI", "ENI.MI", "ERG.MI", "RACE.MI", "FBK.MI", "G.MI", "HER.MI", "INW.MI", "ISP.MI", "IVG.MI", "LDO.MI", "MB.MI", "MONC.MI", "NEXI.MI", "PIR.MI", "PST.MI", "PRY.MI", "REC.MI", "SPM.MI", "SRG.MI", "STLAM.MI", "STMPA.MI", "TEN.MI", "TIT.MI", "TRN.MI", "UCG.MI", "UNI.MI"],
    "BEL 20": ["ABI.BR", "ACKB.BR", "AED.BR", "AGS.BR", "APAM.BR", "ARGX.BR", "BEKB.BR", "COFB.BR", "COLR.BR", "DIE.BR", "ELI.BR", "GBL.BR", "GLPG.BR", "KBC.BR", "LOTB.BR", "MELE.BR", "SOF.BR", "SOLB.BR", "SYENS.BR", "UCB.BR"],
    "OMXS30": ["ABB.ST", "ALFA.ST", "ASSA-B.ST", "ATCO-A.ST", "ATCO-B.ST", "AZN.ST", "BOL.ST", "ELUX-B.ST", "ERIC-B.ST", "ESSITY-B.ST", "EVO.ST", "GETI-B.ST", "HEXA-B.ST", "HM-B.ST", "INVE-B.ST", "KINV-B.ST", "NIBE-B.ST", "NDA-SE.ST", "SAND.ST", "SCA-B.ST", "SEB-A.ST", "SINCH.ST", "SKA-B.ST", "SKF-B.ST", "SHB-A.ST", "SWED-A.ST", "TEL2-B.ST", "TELIA.ST", "VOLV-B.ST"],
    "Nikkei 225": ["1332.T", "1605.T", "1721.T", "1801.T", "1802.T", "1803.T", "1808.T", "1812.T", "1925.T", "1928.T", "1963.T", "2002.T", "2269.T", "2282.T", "2413.T", "2432.T", "2501.T", "2502.T", "2503.T", "2531.T", "2768.T", "2801.T", "2802.T", "2871.T", "2914.T", "3086.T", "3099.T", "3289.T", "3382.T", "3401.T", "3402.T", "3405.T", "3407.T", "3861.T", "3863.T", "4004.T", "4005.T", "4021.T", "4042.T", "4043.T", "4061.T", "4063.T", "4151.T", "4183.T", "4188.T", "4208.T", "4324.T", "4452.T", "4502.T", "4503.T", "4506.T", "4507.T", "4519.T", "4523.T", "4543.T", "4568.T", "4578.T", "4689.T", "4704.T", "4751.T", "4755.T", "4901.T", "4902.T", "4911.T", "5019.T", "5020.T", "5101.T", "5108.T", "5201.T", "5214.T", "5233.T", "5301.T", "5332.T", "5333.T", "5401.T", "5406.T", "5411.T", "5541.T", "5631.T", "5703.T", "5706.T", "5711.T", "5713.T", "5714.T", "5801.T", "5802.T", "5803.T", "6098.T", "6103.T", "6113.T", "6201.T", "6273.T", "6301.T", "6302.T", "6305.T", "6326.T", "6361.T", "6367.T", "6471.T", "6472.T", "6473.T", "6501.T", "6502.T", "6503.T", "6504.T", "6506.T", "6594.T", "6674.T", "6701.T", "6702.T", "6724.T", "6752.T", "6753.T", "6758.T", "6762.T", "6770.T", "6841.T", "6857.T", "6861.T", "6902.T", "6920.T", "6952.T", "6954.T", "6971.T", "6976.T", "6981.T", "6988.T", "7003.T", "7011.T", "7012.T", "7013.T", "7201.T", "7202.T", "7203.T", "7205.T", "7211.T", "7261.T", "7267.T", "7269.T", "7270.T", "7272.T", "7731.T", "7733.T", "7735.T", "7751.T", "7752.T", "7832.T", "7911.T", "7912.T", "7951.T", "7974.T", "8001.T", "8002.T", "8015.T", "8028.T", "8031.T", "8035.T", "8053.T", "8058.T", "8233.T", "8252.T", "8253.T", "8267.T", "8304.T", "8306.T", "8308.T", "8309.T", "8316.T", "8331.T", "8354.T", "8355.T", "8411.T", "8591.T", "8601.T", "8604.T", "8628.T", "8630.T", "8697.T", "8725.T", "8750.T", "8766.T", "8801.T", "8802.T", "8804.T", "8830.T", "9001.T", "9005.T", "9007.T", "9008.T", "9009.T", "9020.T", "9021.T", "9022.T", "9064.T", "9101.T", "9104.T", "9107.T", "9201.T", "9202.T", "9301.T", "9432.T", "9433.T", "9434.T", "9501.T", "9502.T", "9503.T", "9531.T", "9532.T", "9602.T", "9613.T", "9735.T", "9766.T", "9843.T", "9983.T", "9984.T"],
    "SMI Suisse": ["ABBN.SW", "CFR.SW", "GEBN.SW", "GIVN.SW", "HOLN.SW", "LOGN.SW", "LONN.SW", "NESN.SW", "NOVN.SW", "PGHN.SW", "ROG.SW", "SCMN.SW", "SIKA.SW", "SLHN.SW", "SREN.SW", "UBSG.SW", "VATN.SW", "ZURN.SW"],
    "AEX Pays-Bas": ["AALB.AS", "ABN.AS", "AD.AS", "ADYEN.AS", "AKZA.AS", "ASML.AS", "ASRN.AS", "BESI.AS", "DSM-FIR.AS", "EXOR.AS", "HEIA.AS", "IMCD.AS", "INGA.AS", "KPN.AS", "NN.AS", "OCI.AS", "PRX.AS", "REN.AS", "SHELL.AS", "UMG.AS", "VKR.AS", "VOP.AS", "WKL.AS"],
    "Ibex 35": ["ACS.MC", "ACX.MC", "AENA.MC", "AMS.MC", "ANA.MC", "ANE.MC", "BBVA.MC", "BKN.MC", "CABK.MC", "CLNX.MC", "COL.MC", "ELE.MC", "ENG.MC", "FER.MC", "FLUI.MC", "FDR.MC", "GRF.MC", "IAG.MC", "IBE.MC", "IDR.MC", "ITX.MC", "LOG.MC", "MAP.MC", "MEL.MC", "MRL.MC", "MTS.MC", "NTR.MC", "PUIG.MC", "RED.MC", "REP.MC", "ROVI.MC", "SAB.MC", "SAN.MC", "SCYR.MC", "TEF.MC", "UNI.MC"],
    "CSI 300": ["000001.SZ", "000002.SZ", "000063.SZ", "000100.SZ", "000157.SZ", "000333.SZ", "000338.SZ", "000568.SZ", "000596.SZ", "000651.SZ", "000661.SZ", "000725.SZ", "000768.SZ", "000776.SZ", "000792.SZ", "000800.SZ", "000858.SZ", "000876.SZ", "000895.SZ", "000938.SZ", "000963.SZ", "000977.SZ", "001289.SZ", "001979.SZ", "002001.SZ", "002007.SZ", "002027.SZ", "002049.SZ", "002050.SZ", "002120.SZ", "002142.SZ", "002179.SZ", "002180.SZ", "002230.SZ", "002236.SZ", "002241.SZ", "002252.SZ", "002271.SZ", "002304.SZ", "002311.SZ", "002352.SZ", "002371.SZ", "002415.SZ", "002459.SZ", "002460.SZ", "002466.SZ", "002475.SZ", "002493.SZ", "002555.SZ", "002594.SZ", "002709.SZ", "002714.SZ", "002736.SZ", "002812.SZ", "002821.SZ", "002841.SZ", "002916.SZ", "002920.SZ", "002938.SZ", "003006.SZ", "300014.SZ", "300015.SZ", "300033.SZ", "300059.SZ", "300122.SZ", "300124.SZ", "300142.SZ", "300274.SZ", "300308.SZ", "300316.SZ", "300347.SZ", "300408.SZ", "300413.SZ", "300433.SZ", "300450.SZ", "300498.SZ", "300601.SZ", "300628.SZ", "300661.SZ", "300750.SZ", "300760.SZ", "300896.SZ", "300919.SZ", "300957.SZ", "300979.SZ", "300999.SZ", "600000.SS", "600009.SS", "600010.SS", "600011.SS", "600015.SS", "600016.SS", "600018.SS", "600019.SS", "600023.SS", "600028.SS", "600029.SS", "600030.SS", "600031.SS", "600036.SS", "600039.SS", "600048.SS", "600050.SS", "600061.SS", "600085.SS", "600089.SS", "600104.SS", "600111.SS", "600115.SS", "600132.SS", "600150.SS", "600176.SS", "600183.SS", "600188.SS", "600196.SS", "600276.SS", "600309.SS", "600346.SS", "600362.SS", "600383.SS", "600406.SS", "600426.SS", "600436.SS", "600438.SS", "600519.SS", "600547.SS", "600570.SS", "600584.SS", "600585.SS", "600588.SS", "600600.SS", "600660.SS", "600690.SS", "600703.SS", "600741.SS", "600760.SS", "600795.SS", "600803.SS", "600809.SS", "600837.SS", "600887.SS", "600893.SS", "600900.SS", "600905.SS", "600919.SS", "600926.SS", "600941.SS", "600958.SS", "600999.SS", "601006.SS", "601009.SS", "601012.SS", "601021.SS", "601066.SS", "601088.SS", "601111.SS", "601138.SS", "601166.SS", "601169.SS", "601186.SS", "601211.SS", "601225.SS", "601229.SS", "601236.SS", "601238.SS", "601288.SS", "601318.SS", "601319.SS", "601328.SS", "601336.SS", "601360.SS", "601377.SS", "601390.SS", "601398.SS", "601600.SS", "601601.SS", "601607.SS", "601618.SS", "601628.SS", "601633.SS", "601658.SS", "601668.SS", "601669.SS", "601688.SS", "601689.SS", "601727.SS", "601766.SS", "601788.SS", "601800.SS", "601816.SS", "601818.SS", "601838.SS", "601857.SS", "601877.SS", "601878.SS", "601888.SS", "601898.SS", "601899.SS", "601901.SS", "601919.SS", "601939.SS", "601985.SS", "601988.SS", "601989.SS", "601995.SS", "603259.SS", "603260.SS", "603288.SS", "603501.SS", "603659.SS", "603799.SS", "603806.SS", "603833.SS", "603899.SS", "603986.SS", "688008.SS", "688012.SS", "688036.SS", "688041.SS", "688111.SS", "688126.SS", "688187.SS", "688223.SS", "688271.SS", "688303.SS", "688363.SS", "688396.SS", "688561.SS", "688599.SS", "688981.SS"],
    "Hang Seng": ["0001.HK", "0002.HK", "0003.HK", "0005.HK", "0006.HK", "0011.HK", "0012.HK", "0016.HK", "0017.HK", "0027.HK", "0066.HK", "0101.HK", "0175.HK", "0241.HK", "0267.HK", "0288.HK", "0291.HK", "0316.HK", "0386.HK", "0388.HK", "0669.HK", "0700.HK", "0762.HK", "0823.HK", "0836.HK", "0857.HK", "0868.HK", "0883.HK", "0939.HK", "0941.HK", "0960.HK", "0968.HK", "0981.HK", "0992.HK", "1038.HK", "1044.HK", "1088.HK", "1093.HK", "1109.HK", "1113.HK", "1177.HK", "1209.HK", "1211.HK", "1299.HK", "1378.HK", "1398.HK", "1810.HK", "1928.HK", "1929.HK", "1997.HK", "2015.HK", "2020.HK", "2269.HK", "2313.HK", "2318.HK", "2319.HK", "2331.HK", "2382.HK", "2388.HK", "2688.HK", "2899.HK", "3690.HK", "3968.HK", "3988.HK", "6618.HK", "6690.HK", "9618.HK", "9633.HK", "9868.HK", "9888.HK", "9961.HK", "9988.HK", "9999.HK"],
    "ASX 200": ["A2M.AX", "AGL.AX", "ALL.AX", "ALQ.AX", "ALU.AX", "AMC.AX", "AMP.AX", "ANN.AX", "ANZ.AX", "APA.AX", "APE.AX", "APT.AX", "ARB.AX", "ASX.AX", "AWC.AX", "AZJ.AX", "BAP.AX", "BEN.AX", "BGA.AX", "BHP.AX", "BIN.AX", "BKW.AX", "BLD.AX", "BOQ.AX", "BPT.AX", "BSL.AX", "BWP.AX", "BXB.AX", "CAR.AX", "CBA.AX", "CCP.AX", "CDA.AX", "CHC.AX", "CHN.AX", "CIA.AX", "CIP.AX", "CKF.AX", "CLW.AX", "CLY.AX", "CMW.AX", "CNI.AX", "COH.AX", "COL.AX", "CPU.AX", "CQE.AX", "CSL.AX", "CSR.AX", "CUV.AX", "CWY.AX", "DDR.AX", "DEG.AX", "DHG.AX", "DMP.AX", "DOW.AX", "DXS.AX", "EDV.AX", "ELD.AX", "EMR.AX", "EVN.AX", "FBU.AX", "FLT.AX", "FMG.AX", "FPH.AX", "GEM.AX", "GMG.AX", "GNC.AX", "GOR.AX", "GOZ.AX", "GPT.AX", "GNE.AX", "GWA.AX", "HLS.AX", "HVN.AX", "IAG.AX", "IEL.AX", "IFO.AX", "ING.AX", "IPH.AX", "IPL.AX", "IRE.AX", "IVC.AX", "JBHI.AX", "JHG.AX", "JHX.AX", "LFS.AX", "LNK.AX", "LYC.AX", "MFG.AX", "MGR.AX", "MIN.AX", "MP1.AX", "MPL.AX", "MQG.AX", "MMS.AX", "MND.AX", "NAN.AX", "NAB.AX", "NSR.AX", "NST.AX", "NUF.AX", "NWS.AX", "NXT.AX", "ORA.AX", "ORG.AX", "ORI.AX", "OSH.AX", "OZL.AX", "PBH.AX", "PDL.AX", "PLS.AX", "PME.AX", "PMV.AX", "PPT.AX", "PRN.AX", "QAN.AX", "QBE.AX", "QUB.AX", "REA.AX", "RHC.AX", "RIO.AX", "RMD.AX", "RNWR.AX", "RRL.AX", "RWC.AX", "S32.AX", "SCG.AX", "SCP.AX", "SDF.AX", "SGP.AX", "SGR.AX", "SHV.AX", "SIP.AX", "SKC.AX", "SKI.AX", "SLR.AX", "SOL.AX", "STO.AX", "SGM.AX", "SUN.AX", "SVW.AX", "TAH.AX", "TCL.AX", "TLS.AX", "TNE.AX", "TPG.AX", "TWE.AX", "TYR.AX", "VCX.AX", "VEA.AX", "VUK.AX", "WBC.AX", "WTC.AX", "WES.AX", "WOR.AX", "WOW.AX", "WPL.AX", "XRO.AX", "ZIP.AX"],
    "Nifty 50": ["ADANIENT.NS", "ADANIPORTS.NS", "APOLLOHOSP.NS", "ASIANPAINT.NS", "AXISBANK.NS", "BAJAJ-AUTO.NS", "BAJFINANCE.NS", "BAJAJFINSV.NS", "BEL.NS", "BPCL.NS", "BHARTIARTL.NS", "BRITANNIA.NS", "CIPLA.NS", "COALINDIA.NS", "DIVISLAB.NS", "DRREDDY.NS", "EICHERMOT.NS", "GRASIM.NS", "HCLTECH.NS", "HDFCBANK.NS", "HDFCLIFE.NS", "HEROMOTOCO.NS", "HINDALCO.NS", "HINDUNILVR.NS", "ICICIBANK.NS", "ITC.NS", "INDUSINDBK.NS", "INFY.NS", "JSWSTEEL.NS", "KOTAKBANK.NS", "LT.NS", "LTIM.NS", "M&M.NS", "MARUTI.NS", "NTPC.NS", "NESTLEIND.NS", "ONGC.NS", "POWERGRID.NS", "RELIANCE.NS", "SBILIFE.NS", "SHRIRAMFIN.NS", "SBIN.NS", "SUNPHARMA.NS", "TCS.NS", "TATACONSUM.NS", "TATAMOTORS.NS", "TATASTEEL.NS", "TECHM.NS", "TITAN.NS", "ULTRACEMCO.NS", "WIPRO.NS"],
    "Bovespa": ["ABEV3.SA", "ALOS3.SA", "AZUL4.SA", "B3SA3.SA", "BBAS3.SA", "BBDC3.SA", "BBDC4.SA", "BBSE3.SA", "BEEF3.SA", "BPAC11.SA", "BRAP4.SA", "BRFS3.SA", "BRKM5.SA", "CCRO3.SA", "CIEL3.SA", "CMIG4.SA", "CMIN3.SA", "COGN3.SA", "CPFE3.SA", "CPLE6.SA", "CRFB3.SA", "CSAN3.SA", "CSNA3.SA", "CVCB3.SA", "CYRE3.SA", "DXCO3.SA", "EGIE3.SA", "ELET3.SA", "ELET6.SA", "EMBR3.SA", "ENGI11.SA", "EQTL3.SA", "EZTC3.SA", "FLRY3.SA", "GGBR4.SA", "GOAU4.SA", "GOLL4.SA", "HAPV3.SA", "HYPE3.SA", "IGTI11.SA", "IRBR3.SA", "ITSA4.SA", "ITUB4.SA", "JBSS3.SA", "KLBN11.SA", "LREN3.SA", "LWSA3.SA", "MGLU3.SA", "MRFG3.SA", "MRVE3.SA", "MULT3.SA", "NTCO3.SA", "PCAR3.SA", "PETR3.SA", "PETR4.SA", "PETZ3.SA", "PRIO3.SA", "RADL3.SA", "RAIZ4.SA", "RDOR3.SA", "RENT3.SA", "RECV3.SA", "SANB11.SA", "SBSP3.SA", "SLCE3.SA", "SMTO3.SA", "SOMA3.SA", "SUZB3.SA", "TAEE11.SA", "TIMS3.SA", "TOTS3.SA", "UGPA3.SA", "USIM5.SA", "VALE3.SA", "VBBR3.SA", "VIIA3.SA", "VIVT3.SA", "WEGE3.SA", "YDUQ3.SA"]
}


def obtenir_tickers_pour_indice(indice: str):
    if indice == "Tous les marchés":
        tous = []
        for reg_indices in REGIONS.values():
            for idx in reg_indices:
                tous.extend(obtenir_tickers_pour_indice(idx))
        return list(dict.fromkeys(tous))

    if indice in ("SP 500", "S&P 500"):
        en_cache = lire_meta("tickers_sp500")
        now = time.time()
        if isinstance(en_cache, dict):
            cached_list = en_cache.get("tickers")
            ts = en_cache.get("ts", 0.0)
            if isinstance(cached_list, list) and len(cached_list) > 400 and (now - ts) < 86400.0:
                return cached_list
        elif isinstance(en_cache, list) and len(en_cache) > 400:
            ecrire_meta("tickers_sp500", {"ts": now, "tickers": en_cache})
            return en_cache

        try:
            url = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv"
            tickers = pd.read_csv(url)["Symbol"].dropna().astype(str).tolist()
            clean = [t.replace(".", "-") for t in tickers]
            if len(clean) > 400:
                ecrire_meta("tickers_sp500", {"ts": now, "tickers": clean})
                return clean
        except Exception as e:
            print(f"Erreur chargement liste S&P 500: {e}")

        if isinstance(en_cache, dict) and isinstance(en_cache.get("tickers"), list) and len(en_cache["tickers"]) > 400:
            return en_cache["tickers"]
        if isinstance(en_cache, list) and len(en_cache) > 400:
            return en_cache
        return ["AAPL", "MSFT", "GOOGL", "AMZN", "NVDA", "META", "TSLA", "BRK-B", "UNH", "JNJ", "JPM", "V",
                "PG", "MA", "HD", "CVX", "ABBV", "LLY", "MRK", "PEP", "COST", "PFE", "KO", "TMO", "AVGO",
                "MCD", "WMT", "CRM", "CSCO", "ABT", "BAC", "ACN", "LIN"]
    return TICKERS_PAR_INDICE.get(indice, ["MC.PA", "TTE.PA", "AI.PA"])


def _z(m, nom):
    return (m.get(nom) or {}).get("z") or 0.0


def _niveau(m, nom, defaut):
    v = (m.get(nom) or {}).get("niveau")
    return defaut if v is None else v


def _reco(badge, style, conseil):
    return {"badge": badge, "style": style, "conseil": conseil}


def analyser_recommandations_tous_indices(m):
    vix = _niveau(m, "Volatilité VIX", 18.0)
    z_tnx, z_usd, z_cu = _z(m, "Taux 10 Ans"), _z(m, "Index Dollar"), _z(m, "Cuivre")
    z_oil, z_or, z_semi = _z(m, "Pétrole WTI"), _z(m, "Or"), _z(m, "Semi-conducteurs")
    mat = max(z_oil, z_or)
    N = ("Neutre", "badge-neutral")

    def si(cond, vrai, faux=N):
        return vrai if cond else faux

    r = {}
    b, s = si(vix > 25, ("Stress", "badge-warn"), si(vix < 17, ("Calme", "badge-fav")))
    r["SP 500"] = _reco(b, s, f"VIX à {vix:.0f} : " + ("volatilité élevée, réduire la taille des positions." if vix > 25 else
                        "marché calme, bon moment pour un scan large." if vix < 17 else "niveau de volatilité moyen."))
    b, s = si(z_tnx <= -1, ("Taux en baisse", "badge-opp"), si(z_tnx >= 1, ("Taux en hausse", "badge-warn")))
    r["NASDAQ 100"] = _reco(b, s, "Les valeurs de croissance réagissent surtout aux taux longs (actualisation des flux lointains).")
    b, s = si(z_tnx >= 0.5 and vix < 22, ("Value / cycliques", "badge-fav"))
    r["Dow Jones"] = _reco(b, s, "Industrielles et financières profitent de taux soutenus et d'un marché calme.")
    b, s = si(mat >= 1, ("Matières en hausse", "badge-top"), si(mat <= -1, ("Matières en baisse", "badge-warn")))
    r["TSX 60"] = _reco(b, s, "Indice très exposé à l'énergie, aux mines et aux banques : suit pétrole et or.")
    b, s = si(z_tnx >= 0.5, ("Banques / assurances", "badge-fav"))
    r["CAC 40"] = _reco(b, s, "Luxe et financières pèsent lourd : sensible à la consommation mondiale et aux taux.")
    b, s = si(z_usd >= 1 or z_cu >= 1, ("Export porté", "badge-top"))
    r["DAX 40"] = _reco(b, s, "Industrie exportatrice : bénéficie d'un dollar fort et d'une demande industrielle soutenue.")
    r["Euro Stoxx 50"] = _reco("Diversifié", "badge-neutral", "50 grandes capitalisations de la zone euro, sans biais sectoriel marqué.")
    b, s = si(mat >= 1, ("Énergie / mines", "badge-top"))
    r["FTSE 100"] = _reco(b, s, "Pondération élevée en énergie, mines et dividendes élevés.")
    b, s = si(z_tnx >= 0.5, ("Marges bancaires", "badge-fav"))
    r["Ibex 35"] = _reco(b, s, "Banques espagnoles réactives aux taux d'intérêt.")
    b, s = si(z_tnx >= 1, ("Banques", "badge-top"))
    r["FTSE MIB"] = _reco(b, s, "Banques et énergie dominent l'indice.")
    b, s = si(z_semi >= 1, ("Puces en hausse", "badge-opp"), ("Semi-conducteurs", "badge-fav"))
    r["AEX Pays-Bas"] = _reco(b, s, "Indice concentré sur ASML et la chaîne des semi-conducteurs.")
    b, s = si(vix > 20, ("Défensif", "badge-safe"))
    r["BEL 20"] = _reco(b, s, "Santé et holdings : profil plutôt défensif si la nervosité monte.")
    b, s = si(vix > 22, ("Refuge", "badge-safe"), ("Haute qualité", "badge-fav"))
    r["SMI Suisse"] = _reco(b, s, "Santé et consommation défensive, bilans solides, faible cyclicité.")
    r["OMXS30"] = _reco("Industrie nordique", "badge-neutral", "Industrie exportatrice et ingénierie, sensible à la conjoncture européenne.")
    b, s = si(z_usd >= 1, ("Dollar fort", "badge-top"), ("Exportateurs", "badge-fav"))
    r["Nikkei 225"] = _reco(b, s, "Exportateurs sensibles au yen ; vérifier le taux sans risque japonais (voir RF_LOCAL).")
    b, s = si(vix > 25, ("Volatilité", "badge-warn"))
    r["Hang Seng"] = _reco(b, s, "Marché souvent valorisé avec décote ; risque réglementaire et géopolitique à garder en tête.")
    b, s = si(z_cu >= 1, ("Demande industrielle", "badge-opp"))
    r["CSI 300"] = _reco(b, s, "Le cuivre sert de baromètre de la demande industrielle chinoise.")
    b, s = si(mat >= 1 or z_cu >= 1, ("Mines en hausse", "badge-top"), ("Mines et banques", "badge-fav"))
    r["ASX 200"] = _reco(b, s, "Minières et banques dominent l'indice.")
    r["Nifty 50"] = _reco("Croissance", "badge-fav", "Forte croissance domestique ; valorisations souvent élevées : vérifier la marge de sécurité.")
    b, s = si(z_oil >= 1, ("Pétrole en hausse", "badge-top"))
    r["Bovespa"] = _reco(b, s, "Pétrole, minerais et banques : suit les matières premières et les taux locaux.")
    return r


def contexte_macro(m):
    def fiche(nom, cle, fmt):
        d = m.get(cle) or {}
        niveau = d.get("niveau")
        return {"nom": nom, "valeur": "–" if niveau is None else fmt(niveau),
                "var": d.get("var_1m", 0.0), "z": d.get("z", 0.0)}
    return [fiche("VIX", "Volatilité VIX", lambda v: f"{v:.1f}"),
            fiche("Taux US 10 ans", "Taux 10 Ans", lambda v: f"{v:.2f} %"),
            fiche("Dollar (DXY)", "Index Dollar", lambda v: f"{v:.1f}"),
            fiche("Pétrole WTI", "Pétrole WTI", lambda v: f"{v:.1f} $"),
            fiche("Or", "Or", lambda v: f"{v:,.0f} $".replace(",", " ")),
            fiche("Cuivre", "Cuivre", lambda v: f"{v:.2f} $")]


async def _contexte():
    macro = await asyncio.to_thread(analyser_tendances_macro, False)
    recoms = analyser_recommandations_tous_indices(macro)
    regions = [{"nom": reg, "marches": [{"nom": n, "nb": len(TICKERS_PAR_INDICE[n]) if n in TICKERS_PAR_INDICE else 500,
                                          **recoms[n]} for n in noms]} for reg, noms in REGIONS.items()]
    tops = [n for n, v in recoms.items() if v["style"] in ("badge-top", "badge-opp")]
    return macro, recoms, regions, tops


@router.get("/", response_class=HTMLResponse)
async def landing_page(request: Request):
    user = await get_current_user(request)
    if not user:
        return RedirectResponse(url="/login", status_code=303)
    macro, recoms, regions, tops = await _contexte()
    prefs = await asyncio.to_thread(obtenir_preferences, user["id"])
    defaut_indice = prefs.get("dernier_indice") or (tops[0] if tops else "CAC 40")
    return templates.TemplateResponse(request=request, name="index.html", context={
        "user": user,
        "regions": regions, "macro": contexte_macro(macro), "defaut": defaut_indice,
        "tops": tops[:3], "secteurs": SECTEURS}, headers=SANS_CACHE)


@router.get("/run", response_class=HTMLResponse)
async def dashboard_view(request: Request, indice: str = "CAC 40", secteur: str = ""):
    user = await get_current_user(request)
    if not user:
        return RedirectResponse(url="/login", status_code=303)
    await asyncio.to_thread(sauvegarder_preferences, user["id"], {"dernier_indice": indice})
    _, _, regions, _ = await _contexte()
    # TODO: activer le paywall lors du passage en mode payant (ex. bloquer selon acces_pro)
    acces_pro = a_acces_pro(user)
    cfg = {"indice": indice, "secteur": secteur if secteur in SECTEURS else "", "acces_pro": acces_pro}
    return templates.TemplateResponse(request=request, name="dashboard.html", context={
        "user": user,
        "acces_pro": acces_pro,
        "indice": indice, "secteur": cfg["secteur"], "regions": regions, "cfg": cfg}, headers=SANS_CACHE)


@router.get("/stream")
async def flux_donnees_temps_reel(request: Request, indice: str = "CAC 40", secteur: str = "", r: str = ""):
    """Lit EXCLUSIVEMENT depuis le cache SQLite (zéro appel Yahoo Finance côté utilisateur)."""
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Connexion requise")
    secteurs_cibles = [secteur] if secteur in SECTEURS else []
    try:
        reg = lire_reglages(json.loads(r) if r else {})
    except ValueError:
        reg = lire_reglages({})

    def evt(nom, payload):
        return f"event: {nom}\ndata: {json.dumps(json_safe(payload), allow_nan=False)}\n\n"

    async def generer():
        yield evt("statut", {"msg": "Lecture du cache…"})
        suffixe_hyp = cle_hypotheses(reg["hyp"])

        if indice == "Tous les marchés":
            toutes_actions = await asyncio.to_thread(charger_tout_le_cache)
            total_ref = len(toutes_actions)
            if total_ref == 0:
                yield evt("statut", {"msg": "Aucune donnée en cache sur les marchés."})
                yield "event: close\ndata: end\n\n"
                return
            lignes = [a for a in toutes_actions if not secteurs_cibles or a.get("secteur") in secteurs_cibles]
        else:
            tickers = await asyncio.to_thread(obtenir_tickers_pour_indice, indice)
            tickers = list(dict.fromkeys(tickers))
            total_ref = len(tickers)
            if not tickers:
                yield evt("statut", {"msg": "Aucun titre référencé pour cet indice."})
                yield "event: close\ndata: end\n\n"
                return

            cles_recherche = [tk + suffixe_hyp for tk in tickers] if suffixe_hyp else tickers
            cache_map = await asyncio.to_thread(charger_lot_du_cache, cles_recherche)
            if suffixe_hyp and len(cache_map) < len(tickers):
                manquants = [tk for tk in tickers if (tk + suffixe_hyp) not in cache_map]
                fallback_map = await asyncio.to_thread(charger_lot_du_cache, manquants)
                for tk, val in fallback_map.items():
                    cache_map[tk + suffixe_hyp] = val

            lignes = []
            for tk in tickers:
                cle = tk + suffixe_hyp if suffixe_hyp else tk
                row = cache_map.get(cle)
                if row and (not secteurs_cibles or row.get("secteur") in secteurs_cibles):
                    lignes.append(row)

        yield evt("init", {"total": total_ref, "en_cache": len(lignes)})

        for i, row in enumerate(lignes):
            yield f"data: {json.dumps(json_safe(row), allow_nan=False)}\n\n"
            if (i + 1) % 50 == 0 or (i + 1) == len(lignes):
                yield evt("progress", {"done": total_ref, "recus": i + 1, "erreurs": 0})

        if not lignes:
            yield evt("progress", {"done": total_ref, "recus": 0, "erreurs": 0})

        if lignes:
            utiles = [l for l in lignes if not (reg["exclure_fin"] and l.get("est_fin"))]
            scores = await asyncio.to_thread(calculer_scores, utiles, reg["score"])
            yield evt("scores", scores)
            if indice != "Tous les marchés":
                await asyncio.to_thread(
                    journaliser_scan, indice, lignes, total_ref, secteurs_cibles, suffixe_hyp == ""
                )

        yield "event: close\ndata: end\n\n"

    return StreamingResponse(generer(), media_type="text/event-stream",
                             headers={**SANS_CACHE, "X-Accel-Buffering": "no"})


@router.post("/api/scores")
async def recalculer_scores(request: Request):
    try:
        corps = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="JSON invalide")
    lignes = corps.get("lignes") if isinstance(corps, dict) else None
    if not isinstance(lignes, list) or len(lignes) > 3000:
        raise HTTPException(status_code=400, detail="Lignes invalides")
    reg = lire_reglages(corps.get("reglages"))
    utiles = [l for l in lignes if isinstance(l, dict) and l.get("ticker")]
    return await asyncio.to_thread(lambda: json_safe(calculer_scores(utiles, reg["score"])))


@router.post("/api/cache/vider")
async def vider_le_cache(user: dict = Depends(require_admin)):
    _CATALOG_CACHE["ts"] = 0.0
    _CATALOG_CACHE["items"] = []
    return {"supprimes": await asyncio.to_thread(vider_cache)}


@router.get("/api/detail/{ticker}")
async def detail_actualites(ticker: str):
    if not RE_TICKER.match(ticker):
        raise HTTPException(status_code=400, detail="Ticker invalide")
    tk = ticker.upper()
    ligne = await asyncio.to_thread(charger_du_cache, tk, None, 4.0, True)
    nom_entreprise = (ligne or {}).get("nom", "")
    rapport = await asyncio.to_thread(analyser_actualites, tk, nom_entreprise)
    return JSONResponse(content=json_safe(rapport), headers=SANS_CACHE)

@router.get("/api/titre/{ticker}")
async def titre_isole(ticker: str):
    """Lit le titre depuis le cache SQLite (pas d'appel Yahoo côté utilisateur)."""
    if not RE_TICKER.match(ticker):
        raise HTTPException(status_code=400, detail="Ticker invalide")
    ligne = await asyncio.to_thread(charger_du_cache, ticker.upper(), None, 4.0, True)
    if not ligne:
        raise HTTPException(status_code=404, detail="Titre absent du cache (rechargez-le depuis l'interface Admin)")
    return ligne


@router.get("/api/graph-data/{ticker}")
async def api_graph_data(ticker: str, periode: str = "1y", compare: str = ""):
    if not RE_TICKER.match(ticker):
        raise HTTPException(status_code=400, detail="Ticker invalide")
    if periode not in PERIODES_VALIDES:
        periode = "1y"
    compare_clean = compare.strip().upper()
    if compare_clean and not RE_TICKER.match(compare_clean):
        raise HTTPException(status_code=400, detail="Ticker de comparaison invalide")

    data = await asyncio.to_thread(obtenir_donnees_graphique, ticker, periode, compare_clean)
    if not data:
        raise HTTPException(status_code=404, detail="Données graphiques indisponibles pour ce titre.")
    return JSONResponse(content=json_safe(data), headers=SANS_CACHE)


@router.get("/graph/{ticker}", response_class=HTMLResponse)
async def graphique(request: Request, ticker: str, periode: str = "1y"):
    if not RE_TICKER.match(ticker):
        raise HTTPException(status_code=400, detail="Ticker invalide")
    if periode not in PERIODES_VALIDES:
        periode = "1y"
    return templates.TemplateResponse(
        request=request,
        name="chart.html",
        context={
            "ticker": ticker.upper(),
            "periode": periode,
            "periodes": LABELS_PERIODES,
        },
        headers=SANS_CACHE,
    )

@router.get("/api/search/catalog")
async def api_search_catalog(request: Request):
    """Catalogue léger de toutes les actions en cache pour la recherche instantanée Ctrl+K."""
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Connexion requise")

    now = time.time()
    if _CATALOG_CACHE["items"] and (now - _CATALOG_CACHE["ts"]) < 60.0:
        return JSONResponse(content={"items": _CATALOG_CACHE["items"]})

    actions = await asyncio.to_thread(charger_tout_le_cache)
    catalogue = []
    for a in actions:
        indices_liste = a.get("indices_liste") or ([a["indice"]] if a.get("indice") else [])
        indice_principal = indices_liste[0] if indices_liste else ""
        catalogue.append({
            "ticker": a.get("ticker", ""),
            "nom": a.get("nom", ""),
            "secteur": a.get("secteur", ""),
            "indice": indice_principal,
            "indices": indices_liste,
            "continent": a.get("continent", ""),
            "devise": a.get("devise", ""),
            "prix": a.get("prix"),
            "cap_usd_md": a.get("cap_usd_md"),
            "signal": a.get("signal", ""),
        })
    catalogue.sort(key=lambda x: x["ticker"])
    _CATALOG_CACHE["ts"] = now
    _CATALOG_CACHE["items"] = catalogue
    return JSONResponse(content={"items": catalogue})


@router.get("/api/user/watchlists")
async def api_get_watchlists(request: Request):
    """Retourne les listes de suivi nommées et les tickers associés à l'utilisateur connecté."""
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Connexion requise")
    res = await asyncio.to_thread(lire_watchlists_utilisateur, user["id"])
    return JSONResponse(content=res)


@router.post("/api/user/watchlists")
async def api_post_watchlists(request: Request):
    """Ajoute, retire un ticker d'une liste ou crée/supprime une liste de suivi."""
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Connexion requise")
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status_code=400, detail="JSON invalide")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Corps JSON invalide")
    action = str(body.get("action") or "toggle")
    list_name = str(body.get("list_name") or "")
    ticker = str(body.get("ticker") or "").strip().upper()
    if ticker and not RE_TICKER.match(ticker):
        raise HTTPException(status_code=400, detail="Ticker invalide")
    res = await asyncio.to_thread(
        modifier_watchlist_utilisateur, user["id"], action=action, list_name=list_name, ticker=ticker
    )
    return JSONResponse(content=res)


# ---------------------------------------------------------------------------
# Contexte de marché en direct (49 indicateurs, avec cache mémoire TTL 5 min)
# ---------------------------------------------------------------------------
MACRO_ACTIFS = [
    # Groupe macro : Taux, volatilité, devises & liquidité (11)
    {"ticker": "^VIX", "nom": "Volatilité VIX", "groupe": "macro", "dec": 1, "unite": "", "secteur": None,
     "description": "Volatilité implicite à 30 jours anticipée sur les options du S&P 500.",
     "impact": "Une hausse traduit une aversion au risque favorable aux valeurs défensives et pénalisante pour les actifs spéculatifs."},
    {"ticker": "^TNX", "nom": "Taux US 10 ans", "groupe": "macro", "dec": 2, "unite": " %", "secteur": "Financial Services",
     "description": "Rendement des obligations souveraines américaines à 10 ans, taux d'actualisation de référence.",
     "impact": "Sa hausse comprime les multiples des valeurs de croissance (tech) et soutient les marges nettes d'intérêt des banques."},
    {"ticker": "^TYX", "nom": "Taux US 30 ans", "groupe": "macro", "dec": 2, "unite": " %", "secteur": "Real Estate",
     "description": "Rendement des emprunts d'État américains à 30 ans, reflet des anticipations d'inflation longue.",
     "impact": "Un niveau élevé renchérit le coût de financement long terme, pesant sur l'immobilier et les utilities."},
    {"ticker": "^IRX", "nom": "Taux US 3 mois", "groupe": "macro", "dec": 2, "unite": " %", "secteur": "Financial Services",
     "description": "Rendement des bons du Trésor US à 13 semaines, étroitement lié au taux directeur de la Fed.",
     "impact": "Mesure le coût du loyer de l'argent à court terme ; un repli annonce une détente monétaire favorable aux actions."},
    {"ticker": "DX-Y.NYB", "nom": "Dollar (DXY)", "groupe": "macro", "dec": 1, "unite": "", "secteur": None,
     "description": "Indice mesurant la force du dollar américain face à un panier de six grandes devises.",
     "impact": "Un dollar fort pèse sur les résultats rapatriés des multinationales US et sur les matières premières cotées en USD."},
    {"ticker": "EURUSD=X", "nom": "EUR / USD", "groupe": "macro", "dec": 3, "unite": " $", "secteur": None,
     "description": "Taux de change de l'euro exprimé en dollars américains.",
     "impact": "Un euro faible améliore la compétitivité-prix des exportateurs européens (luxe, aéronautique, industrie)."},
    {"ticker": "USDJPY=X", "nom": "USD / JPY", "groupe": "macro", "dec": 1, "unite": " ¥", "secteur": None,
     "description": "Nombre de yens japonais pour un dollar américain.",
     "impact": "Un yen faible dope les bénéfices des grands groupes exportateurs japonais (automobile, électronique)."},
    {"ticker": "GBPUSD=X", "nom": "GBP / USD", "groupe": "macro", "dec": 3, "unite": " $", "secteur": None,
     "description": "Taux de change de la livre sterling face au dollar américain.",
     "impact": "Sert de baromètre de la confiance envers l'économie britannique et soutient les grandes valeurs internationales du FTSE."},
    {"ticker": "EURCHF=X", "nom": "EUR / CHF", "groupe": "macro", "dec": 3, "unite": " CHF", "secteur": None,
     "description": "Parité entre l'euro et le franc suisse, devise refuge européenne.",
     "impact": "Une baisse signale une recherche de sécurité ; un franc fort pèse sur la traduction des revenus des exportateurs suisses."},
    {"ticker": "USDCNY=X", "nom": "USD / CNY", "groupe": "macro", "dec": 3, "unite": " ¥", "secteur": None,
     "description": "Taux de change entre le dollar américain et le yuan chinois onshore.",
     "impact": "Indicateur des flux commerciaux et de la politique de change chinoise, sensible pour le luxe et les matières premières."},
    {"ticker": "BTC-USD", "nom": "Bitcoin (liquidité)", "groupe": "macro", "dec": 0, "unite": " $", "secteur": "Technology",
     "description": "Principal actif numérique, souvent utilisé comme thermomètre de la liquidité mondiale et de l'appétit au risque.",
     "impact": "Une tendance haussière coïncide fréquemment avec des conditions financières accommodantes pour la tech à fort bêta."},

    # Groupe energie : Énergie & transition (8)
    {"ticker": "CL=F", "nom": "Pétrole WTI", "groupe": "energie", "dec": 1, "unite": " $", "secteur": "Energy",
     "description": "Contrat à terme sur le brut léger américain (West Texas Intermediate).",
     "impact": "Soutient les flux de trésorerie des pétrolières et parapétrolières mais alourdit la facture des transports et de la chimie."},
    {"ticker": "BZ=F", "nom": "Pétrole Brent", "groupe": "energie", "dec": 1, "unite": " $", "secteur": "Energy",
     "description": "Référence mondiale pour le prix du pétrole brut issu de la mer du Nord.",
     "impact": "Détermine directement les marges d'extraction des majors européennes et ravive les anticipations d'inflation en cas de flambée."},
    {"ticker": "NG=F", "nom": "Gaz naturel", "groupe": "energie", "dec": 2, "unite": " $", "secteur": "Energy",
     "description": "Contrat à terme sur le gaz naturel américain (Henry Hub).",
     "impact": "Une baisse soulage les industries électro-intensives (acier, chimie, engrais) et les services aux collectivités."},
    {"ticker": "RB=F", "nom": "Essence RBOB", "groupe": "energie", "dec": 2, "unite": " $", "secteur": "Energy",
     "description": "Carburant de référence aux États-Unis reflétant les marges de raffinage.",
     "impact": "Une hausse pèse sur le pouvoir d'achat des ménages (conso. cyclique) mais profite aux raffineurs intégrés."},
    {"ticker": "HO=F", "nom": "Fioul / Diesel", "groupe": "energie", "dec": 2, "unite": " $", "secteur": "Industrials",
     "description": "Distillat moyen utilisé pour le fret routier, maritime, l'industrie et le chauffage.",
     "impact": "Son renchérissement réduit les marges des transporteurs et logisticiens tout en stimulant l'activité de raffinage."},
    {"ticker": "URA", "nom": "Uranium (ETF)", "groupe": "energie", "dec": 1, "unite": " $", "secteur": "Energy",
     "description": "Panier d'entreprises minières d'uranium et d'acteurs du cycle nucléaire.",
     "impact": "Reflète la demande électrique décarbonée (centres de données, électrification) et profite aux producteurs de combustible."},
    {"ticker": "TAN", "nom": "Énergie solaire", "groupe": "energie", "dec": 1, "unite": " $", "secteur": "Utilities",
     "description": "ETF regroupant les fabricants de panneaux, onduleurs et développeurs solaires.",
     "impact": "Très sensible aux taux d'intérêt longs et aux subventions ; rebondit lorsque le coût du capital diminue."},
    {"ticker": "ICLN", "nom": "Énergies propres", "groupe": "energie", "dec": 1, "unite": " $", "secteur": "Utilities",
     "description": "Panier mondial d'acteurs de l'éolien, du solaire, de l'hydrogène et des réseaux électriques.",
     "impact": "Indicateur de la dynamique d'investissement dans la transition énergétique et de la sensibilité aux taux longs."},

    # Groupe materiaux : Métaux & matériaux industriels (12)
    {"ticker": "GC=F", "nom": "Or", "groupe": "materiaux", "dec": 0, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal précieux de référence contre l'incertitude monétaire, géopolitique et les taux réels négatifs.",
     "impact": "Sa progression améliore les marges des sociétés minières aurifères et signale souvent un climat macroéconomique prudent."},
    {"ticker": "SI=F", "nom": "Argent", "groupe": "materiaux", "dec": 2, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal à la fois précieux et industriel (photovoltaïque, électronique, soudures).",
     "impact": "Combine protection monétaire et sensibilité au cycle manufacturier ; amplifie généralement les mouvements de l'or."},
    {"ticker": "HG=F", "nom": "Cuivre", "groupe": "materiaux", "dec": 2, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal conducteur essentiel à l'électrification, aux réseaux, à la construction et à l'industrie.",
     "impact": "Surnommé « Dr Copper » : sa hausse valide une reprise industrielle et soutient les groupes miniers diversifiés."},
    {"ticker": "SLX", "nom": "Acier (ETF)", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "Indice des producteurs mondiaux d'acier et de minerai de fer.",
     "impact": "Baromètre des dépenses d'infrastructure, de l'automobile et de la construction ; sensible au cycle chinois."},
    {"ticker": "ALI=F", "nom": "Aluminium", "groupe": "materiaux", "dec": 0, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal léger clé pour l'aéronautique, l'emballage, l'automobile et les câbles électriques.",
     "impact": "Fortement dépendant des prix de l'électricité ; une hausse favorise les fonderies intégrées à bas coût énergétique."},
    {"ticker": "PL=F", "nom": "Platine", "groupe": "materiaux", "dec": 0, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal du groupe platine utilisé dans la catalyse industrielle, l'hydrogène et la joaillerie.",
     "impact": "Lié à l'activité industrielle européenne/asiatique et aux perspectives des technologies d'électrolyse."},
    {"ticker": "PA=F", "nom": "Palladium", "groupe": "materiaux", "dec": 0, "unite": " $", "secteur": "Basic Materials",
     "description": "Métal industriel principalement utilisé dans les pots catalytiques des véhicules thermiques et hybrides.",
     "impact": "Reflète le rythme de production automobile mondiale et la substitution progressive vers l'électrique."},
    {"ticker": "LIT", "nom": "Lithium & Batteries", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "ETF couvrant l'extraction de lithium et la chaîne de valeur des batteries électriques.",
     "impact": "Mesure l'équilibre offre/demande des véhicules électriques et du stockage stationnaire d'énergie."},
    {"ticker": "REMX", "nom": "Terres rares", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "Acteurs de l'extraction et du raffinage des terres rares et métaux stratégiques (aimants, défense).",
     "impact": "Très sensible aux tensions géopolitiques et à la réindustrialisation des chaînes d'approvisionnement critiques."},
    {"ticker": "CUT", "nom": "Bois & Papier", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "Panier mondial de producteurs de bois d'œuvre, pâte à papier et emballages.",
     "impact": "Suit la santé du secteur de la construction résidentielle et la demande de carton liée au commerce électronique."},
    {"ticker": "PICK", "nom": "Métaux & Mines", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "ETF mondial des géants miniers diversifiés (fer, cuivre, nickel, zinc) hors or.",
     "impact": "Reflète l'investissement mondial en infrastructures et la demande industrielle des pays émergents."},
    {"ticker": "PHO", "nom": "Eau & Infrastructures", "groupe": "materiaux", "dec": 1, "unite": " $", "secteur": "Utilities",
     "description": "Entreprises spécialisées dans le traitement, la distribution et les équipements hydrauliques.",
     "impact": "Thématique défensive portée par les plans de modernisation des réseaux d'eau et le besoin industriel."},

    # Groupe agriculture : Agriculture & engrais (7)
    {"ticker": "ZW=F", "nom": "Blé", "groupe": "agriculture", "dec": 0, "unite": " ¢", "secteur": "Consumer Defensive",
     "description": "Contrat à terme sur le blé coté à Chicago (CBOT), en cents par boisseau.",
     "impact": "Une flambée accroît les coûts d'intrants de l'agroalimentaire mais soutient les revenus agricoles et l'agrobusiness."},
    {"ticker": "ZC=F", "nom": "Maïs", "groupe": "agriculture", "dec": 0, "unite": " ¢", "secteur": "Consumer Defensive",
     "description": "Contrat de référence sur le maïs, utilisé pour l'alimentation animale, l'amidon et l'éthanol.",
     "impact": "Influencé par la météo et le prix de l'énergie ; un repli allège les marges des transformateurs alimentaires."},
    {"ticker": "ZS=F", "nom": "Soja", "groupe": "agriculture", "dec": 0, "unite": " ¢", "secteur": "Consumer Defensive",
     "description": "Oléagineux majeur pour les protéines animales, les huiles végétales et le biodiesel.",
     "impact": "Baromètre des échanges agricoles Amériques-Asie et des marges de trituration agro-industrielle."},
    {"ticker": "KC=F", "nom": "Café", "groupe": "agriculture", "dec": 1, "unite": " ¢", "secteur": "Consumer Defensive",
     "description": "Contrat sur le café Arabica (ICE), référence des torréfacteurs mondiaux.",
     "impact": "Une hausse prolongée comprime les marges des acteurs de la distribution alimentaire et des boissons."},
    {"ticker": "SB=F", "nom": "Sucre", "groupe": "agriculture", "dec": 1, "unite": " ¢", "secteur": "Consumer Defensive",
     "description": "Sucre brut mondial (n°11), lié à la consommation alimentaire et à la production d'éthanol au Brésil.",
     "impact": "Renchérit le coût des matières premières des confiseurs et fabricants de boissons."},
    {"ticker": "CC=F", "nom": "Cacao", "groupe": "agriculture", "dec": 0, "unite": " $", "secteur": "Consumer Defensive",
     "description": "Contrat à terme sur les fèves de cacao, sensible aux récoltes d'Afrique de l'Ouest.",
     "impact": "Les tensions d'offre pèsent directement sur la rentabilité des chocolatiers et groupes agroalimentaires."},
    {"ticker": "MOO", "nom": "Agrobusiness & Engrais", "groupe": "agriculture", "dec": 1, "unite": " $", "secteur": "Basic Materials",
     "description": "ETF regroupant producteurs d'engrais, semenciers, machinisme agricole et négoce.",
     "impact": "Bénéficie de prix agricoles élevés incitant les exploitants à investir dans les rendements et les engrais."},

    # Groupe secteurs : Fret & baromètres sectoriels (11)
    {"ticker": "BDRY", "nom": "Fret maritime", "groupe": "secteurs", "dec": 2, "unite": " $", "secteur": "Industrials",
     "description": "Indice reflétant les tarifs d'affrètement du vrac sec maritime (minerai, charbon, céréales).",
     "impact": "Indicateur avancé du commerce physique mondial ; soutient les armateurs mais renchérit les importations."},
    {"ticker": "IYT", "nom": "Transports & Logistique", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Industrials",
     "description": "ETF des transporteurs ferroviaires, routiers, aériens et messageries américaines (théorie de Dow).",
     "impact": "Confirme la vitalité de l'économie réelle et de la circulation des marchandises entre producteurs et consommateurs."},
    {"ticker": "^SOX", "nom": "Semi-conducteurs", "groupe": "secteurs", "dec": 0, "unite": "", "secteur": "Technology",
     "description": "Indice PHLX Semiconductor regroupant concepteurs, fondeurs et équipementiers de puces.",
     "impact": "Moteur cyclique de la technologie mondiale, porté par l'IA, les centres de données et l'électronique."},
    {"ticker": "IGV", "nom": "Logiciels & Cloud", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Technology",
     "description": "Panier d'éditeurs de logiciels d'entreprise, cybersécurité et plateformes SaaS.",
     "impact": "Mesure l'appétit des entreprises pour les dépenses IT récurrentes et la valorisation des flux longs."},
    {"ticker": "ITA", "nom": "Aéro & Défense", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Industrials",
     "description": "ETF des grands maîtres d'œuvre aéronautiques et de défense.",
     "impact": "Porté par les carnets de commandes aéronautiques civils et la hausse des budgets de défense occidentaux."},
    {"ticker": "XLF", "nom": "Banques US", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Financial Services",
     "description": "Secteur financier américain (banques universelles, assureurs, gestionnaires d'actifs).",
     "impact": "Profite d'une pente de taux positive, d'une croissance saine du crédit et de la reprise des fusions-acquisitions."},
    {"ticker": "ITB", "nom": "Construction US", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Consumer Cyclical",
     "description": "Constructeurs immobiliers résidentiels et fournisseurs de matériaux de bâtiment.",
     "impact": "Très réactif aux taux hypothécaires et aux mises en chantier ; indicateur avancé du cycle domestique."},
    {"ticker": "VNQ", "nom": "Immobilier / REITs", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Real Estate",
     "description": "Foncières cotées américaines (logistique, bureaux, commerce, résidentiel, tours télécoms).",
     "impact": "Classe d'actifs de rendement très sensible aux taux longs ; rebondit dès que les rendements obligataires refluent."},
    {"ticker": "XBI", "nom": "Biotech", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Healthcare",
     "description": "Indice équipondéré des sociétés de biotechnologie en phase clinique ou commerciale.",
     "impact": "Forte sensibilité aux conditions de financement et aux opérations de rachat par les grands laboratoires."},
    {"ticker": "XLP", "nom": "Conso. défensive", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Consumer Defensive",
     "description": "Biens de consommation courante (alimentation, boissons, hygiène, distribution essentielle).",
     "impact": "Surperforme généralement en phase de ralentissement économique grâce à la stabilité des volumes et des dividendes."},
    {"ticker": "XLY", "nom": "Conso. cyclique", "groupe": "secteurs", "dec": 1, "unite": " $", "secteur": "Consumer Cyclical",
     "description": "Distribution discrétionnaire, e-commerce, automobile, hôtellerie et loisirs.",
     "impact": "Son ratio face à XLP mesure la confiance des ménages et l'orientation cyclique du marché actions."},
]


def _recuperer_macro_direct() -> list:
    """Télécharge en direct les 49 indicateurs macro/matières premières sur 1 an sans cache SQLite."""
    tickers = [m["ticker"] for m in MACRO_ACTIFS]
    df = yf.download(
        tickers,
        period="1y",
        interval="1d",
        group_by="ticker",
        auto_adjust=True,
        progress=False,
        threads=True,
    )

    items = []
    for ind in MACRO_ACTIFS:
        tk = ind["ticker"]
        prix = None
        var_1j = None
        var_1m = None
        var_1a = None
        min_52s = None
        max_52s = None
        spark = []
        try:
            serie = None
            if df is not None and not df.empty:
                if isinstance(df.columns, pd.MultiIndex):
                    if tk in df.columns.get_level_values(0):
                        sous = df[tk]
                        if "Close" in sous.columns:
                            serie = sous["Close"].dropna()
                elif "Close" in df.columns and len(tickers) == 1:
                    serie = df["Close"].dropna()

            if serie is not None and len(serie) >= 1:
                dernier = float(serie.iloc[-1])
                if math.isfinite(dernier):
                    prix = dernier

                if len(serie) >= 2:
                    avant_dernier = float(serie.iloc[-2])
                    if math.isfinite(dernier) and math.isfinite(avant_dernier) and avant_dernier != 0:
                        v1j = (dernier - avant_dernier) / avant_dernier * 100.0
                        if math.isfinite(v1j):
                            var_1j = v1j

                prec_1m = float(serie.iloc[max(0, len(serie) - 22)])
                if math.isfinite(dernier) and math.isfinite(prec_1m) and prec_1m != 0:
                    v1m = (dernier - prec_1m) / prec_1m * 100.0
                    if math.isfinite(v1m):
                        var_1m = v1m

                prec_1a = float(serie.iloc[0])
                if math.isfinite(dernier) and math.isfinite(prec_1a) and prec_1a != 0:
                    v1a = (dernier - prec_1a) / prec_1a * 100.0
                    if math.isfinite(v1a):
                        var_1a = v1a

                lo = float(serie.min())
                hi = float(serie.max())
                if math.isfinite(lo):
                    min_52s = lo
                if math.isfinite(hi):
                    max_52s = hi

                for v in serie.iloc[-30:]:
                    fv = float(v)
                    if math.isfinite(fv):
                        spark.append(round(fv, 4))
        except Exception:
            prix = None
            var_1j = None
            var_1m = None
            var_1a = None
            min_52s = None
            max_52s = None
            spark = []

        items.append({
            "ticker": tk,
            "nom": ind["nom"],
            "groupe": ind["groupe"],
            "dec": ind["dec"],
            "unite": ind["unite"],
            "secteur": ind.get("secteur"),
            "description": ind["description"],
            "impact": ind["impact"],
            "prix": prix,
            "var_1j": var_1j,
            "var_1m": var_1m,
            "var_1a": var_1a,
            "min_52s": min_52s,
            "max_52s": max_52s,
            "spark": spark,
        })
    return items


@router.get("/api/macro")
async def api_macro_direct(request: Request, force: bool = False):
    """Retourne les 49 indicateurs macroéconomiques, matières premières et sectoriels (cache TTL 5 min)."""
    user = await get_current_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="Connexion requise")
    now = time.time()
    if not force and _MACRO_CACHE["items"] and (now - _MACRO_CACHE["ts"]) < 300.0:
        return JSONResponse(content={"items": _MACRO_CACHE["items"]}, headers=SANS_CACHE)
    try:
        items = await asyncio.to_thread(_recuperer_macro_direct)
    except Exception as e:
        if _MACRO_CACHE["items"]:
            return JSONResponse(content={"items": _MACRO_CACHE["items"]}, headers=SANS_CACHE)
        raise HTTPException(status_code=502, detail=f"Erreur récupération macro : {e}")
    _MACRO_CACHE["ts"] = now
    _MACRO_CACHE["items"] = items
    return JSONResponse(content={"items": items}, headers=SANS_CACHE)