import { getInventoryStatus, getInventoryStorageDisplay } from "@/utils/inventory";
import type { InventoryItem } from "./types";
export type PantryFreshness = "expired" | "soon" | "fresh" | "unknown" | "used";
export function pantryFreshness(item: InventoryItem, today = new Date()): PantryFreshness {
  const s=getInventoryStatus(item,today);
  if(s.freshness==="used_up")return "used";
  if(s.freshness==="expired")return "expired";
  if(s.freshness==="urgent"||s.freshness==="expiring")return "soon";
  if(s.daysRemaining===null)return "unknown";
  return "fresh";
}
export function pantryCounts(items:InventoryItem[],today=new Date()){
  const counts={expired:0,soon:0,fresh:0,unknown:0,used:0};
  for(const item of items)counts[pantryFreshness(item,today)]++;
  return counts;
}
export function pantryVisible(items:InventoryItem[], query:string, status:PantryFreshness|"all", today=new Date()){
  const term=query.trim().toLocaleLowerCase();
  const rank:Record<PantryFreshness,number>={expired:0,soon:1,fresh:2,unknown:3,used:4};
  return items.filter(i=>(status==="all"||pantryFreshness(i,today)===status)&&(!term||[i.food_name,i.category,i.storage_location,getInventoryStorageDisplay(i.storage_location)].some(v=>String(v??"").toLocaleLowerCase().includes(term))))
    .sort((a,b)=>rank[pantryFreshness(a,today)]-rank[pantryFreshness(b,today)]||(getInventoryStatus(a,today).daysRemaining??Infinity)-(getInventoryStatus(b,today).daysRemaining??Infinity)||a.id-b.id);
}
export function pantryExpiryLabel(item:InventoryItem,today=new Date()){
  const f=pantryFreshness(item,today), n=getInventoryStatus(item,today).daysRemaining;
  return f==="used"?"已用完":f==="unknown"?"日期未知":f==="expired"?"已过期 "+Math.abs(n!)+"天":n===0?"今天到期":"剩 "+n+"天";
}
