import {pantryCounts,pantryVisible,pantryExpiryLabel} from "./pantryDisplay";
import type {InventoryItem} from "./types";
const today=new Date(2026,11,24,12);
const mk=(id:number,name:string,date:string,storage="冷藏",available=true)=>({id,food_name:name,category:"蔬菜",expiration_date:date,storage_location:storage,quantity:"",is_available:available} as InventoryItem);
const rows=[mk(1,"鸡蛋","2026-12-24"),mk(2,"番茄","2026-12-23"),mk(3,"米","2027-01-15","常温"),mk(4,"豆腐",""),mk(5,"已用完","", "冷藏",false),mk(6,"蔬菜","2026-12-27")];
test("counts actual availability and 3-day boundary without inventing dates",()=>{expect(pantryCounts(rows,today)).toEqual({expired:1,soon:2,fresh:1,unknown:1,used:1});expect(pantryExpiryLabel(rows[3],today)).toBe("日期未知");expect(pantryExpiryLabel(rows[0],today)).toBe("今天到期");});
test("sorts expired first, exact dates, unknown and used last, and searches actual records",()=>{expect(pantryVisible(rows,"","all",today).map(x=>x.id)).toEqual([2,1,6,3,4,5]);expect(pantryVisible(rows,"常温","all",today).map(x=>x.id)).toEqual([3]);expect(pantryVisible(rows,"","soon",today).map(x=>x.id)).toEqual([1,6]);expect(rows.map(x=>x.id)).toEqual([1,2,3,4,5,6]);});
