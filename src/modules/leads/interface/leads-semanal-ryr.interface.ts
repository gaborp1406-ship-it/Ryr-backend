export interface ILeadsSemanalFila {
    semana_inicio: string;
    semana_fin: string;
    es_total: boolean;
    fecha: string | null;
    central: number;
    moratta: number;
    origen: number;
    lumina: number;
    cascanueces: number;
    sienna: number;
    todos: number;
    eleva: number;
    innova: number;
    vivalia: number;
    total_dia: number;
}

export interface ILeadsSemana {
    semana_inicio: string;
    semana_fin: string;
    dias: ILeadsSemanalFila[];
    total: ILeadsSemanalFila;
}