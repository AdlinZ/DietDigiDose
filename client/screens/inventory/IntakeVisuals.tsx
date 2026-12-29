import { useState } from "react";
import { SvgXml } from "react-native-svg";
import { Image, Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import type { CatalogFood } from "./catalogSelection";

const categoryIcons = ["star","leaf","egg","apple-whole","bottle-water","fish","wheat-awn","ellipsis"] as const;
export function CatalogIcon({index,active}:{index:number;active:boolean}) {
  const colors = ["accent-brand-strong","accent-brand","accent-warm","accent-critical","accent-info","accent-info","accent-warm","accent-copy-muted"];
  return <FontAwesome6 name={categoryIcons[index]??"ellipsis"} size={20} colorClassName={active?"accent-brand-strong":colors[index]}/>;
}
export function StorageBadge({location}:{location:string}) {
  const frozen=location==="冷冻", fridge=location==="冷藏";
  return <View className={frozen?"self-center rounded-full bg-info-soft px-2 py-0.5":fridge?"self-center rounded-full bg-brand-soft px-2 py-0.5":"self-center rounded-full bg-warm-soft px-2 py-0.5"}><Text className={frozen?"text-[11px] font-bold text-info":fridge?"text-[11px] font-bold text-brand":"text-[11px] font-bold text-warm"}>{location}</Text></View>;
}
export function StorageText({location}:{location:string}) {return <Text className={location==="冷冻"?"font-bold text-info":location==="冷藏"?"font-bold text-brand":"font-bold text-warm"}>{location}</Text>;}
// Decorative, generic ingredient illustrations from the approved R7 prototype.
// Never set these as inventory evidence or treat them as actual food photos.
const illustrations = {
  "eggs": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F2ECE0\"/><rect x=\"12\" y=\"48\" width=\"56\" height=\"18\" rx=\"6\" fill=\"#C4B6A6\"/><ellipse cx=\"29\" cy=\"42\" rx=\"11\" ry=\"15\" fill=\"#E9CFAF\" stroke=\"#C8A984\" stroke-width=\"1.8\"/><ellipse cx=\"51\" cy=\"42\" rx=\"11\" ry=\"15\" fill=\"#DFBE99\" stroke=\"#C09E77\" stroke-width=\"1.8\"/><ellipse cx=\"40\" cy=\"37\" rx=\"11\" ry=\"15\" fill=\"#F5DFC3\" stroke=\"#CFAF8B\" stroke-width=\"1.8\"/></svg>",
  "milk": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#EAF1EC\"/><path d=\"M28 26L36 16H44L52 26H28Z\" fill=\"#DDE7DF\"/><rect x=\"26\" y=\"26\" width=\"28\" height=\"40\" rx=\"4\" fill=\"#FFFDF9\" stroke=\"#C4D4C7\" stroke-width=\"2.2\"/><rect x=\"26\" y=\"42\" width=\"28\" height=\"12\" fill=\"#143B1E\" fill-opacity=\"0.86\"/><circle cx=\"40\" cy=\"34\" r=\"4\" fill=\"#688340\"/></svg>",
  "carrot": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F5EFE3\"/><path d=\"M48 22C52 16 58 14 62 16C58 20 54 24 50 26\" stroke=\"#516A2E\" stroke-width=\"3.6\" stroke-linecap=\"round\"/><path d=\"M44 20C44 14 48 10 52 10\" stroke=\"#688340\" stroke-width=\"3.6\" stroke-linecap=\"round\"/><path d=\"M49 27C54 32 50 44 40 54C30 64 21 67 19 65C17 63 20 54 30 44C40 34 44 22 49 27Z\" fill=\"#DF7A3B\"/><path d=\"M36 40L42 44M29 49L34 52\" stroke=\"#B8561F\" stroke-width=\"2.4\" stroke-linecap=\"round\"/></svg>",
  "tomato": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F8ECE8\"/><circle cx=\"40\" cy=\"44\" r=\"20\" fill=\"#D6523E\"/><path d=\"M40 24L34 18M40 24L46 18M40 24L40 16M40 24L31 24M40 24L49 24\" stroke=\"#516A2E\" stroke-width=\"3\" stroke-linecap=\"round\"/><ellipse cx=\"33\" cy=\"38\" rx=\"3.5\" ry=\"6\" transform=\"rotate(-20 33 38)\" fill=\"#F7B1A2\" fill-opacity=\"0.55\"/></svg>",
  "apple": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F6ECE7\"/><path d=\"M40 24C40 18 43 14 47 13\" stroke=\"#6C523B\" stroke-width=\"3.2\" stroke-linecap=\"round\"/><path d=\"M42 21C47 17 54 17 56 21C52 24.4 46 24.4 42 21Z\" fill=\"#688340\"/><path d=\"M40 26C31 23 21 30 22 44C23 57 31 66 38.4 64.4C39.6 64 40.4 64 41.6 64.4C49 66 57 57 58 44C59 30 49 23 40 26Z\" fill=\"#C95244\"/><ellipse cx=\"33\" cy=\"38\" rx=\"4.4\" ry=\"8\" transform=\"rotate(-18 33 38)\" fill=\"#F3B09E\" fill-opacity=\"0.55\"/></svg>",
  "broccoli": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#ECF2E5\"/><path d=\"M35 44H45L43 64H37L35 44Z\" fill=\"#9BB575\"/><circle cx=\"28\" cy=\"38\" r=\"11\" fill=\"#516A2E\"/><circle cx=\"52\" cy=\"38\" r=\"11\" fill=\"#516A2E\"/><circle cx=\"40\" cy=\"29\" r=\"13\" fill=\"#688340\"/><circle cx=\"34\" cy=\"38\" r=\"9\" fill=\"#688340\"/><circle cx=\"46\" cy=\"38\" r=\"9\" fill=\"#5B7834\"/></svg>",
  "chicken": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F6EFEA\"/><path d=\"M24 44C24 31 36 24 48 26C56 27 60 35 56 44C52 53 40 58 30 56C25 55 24 50 24 44Z\" fill=\"#EBBAA7\" stroke=\"#D59A84\" stroke-width=\"2\"/><path d=\"M32 42C36 38 44 38 48 41\" stroke=\"#FFFDF9\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-opacity=\"0.7\"/></svg>",
  "beef": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F5EAE8\"/><rect x=\"18\" y=\"24\" width=\"44\" height=\"32\" rx=\"12\" fill=\"#B5493E\"/><path d=\"M26 36C32 32 42 32 50 38M28 46C36 42 46 44 54 42\" stroke=\"#F6DCD8\" stroke-width=\"2.5\" stroke-linecap=\"round\"/></svg>",
  "shrimp": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F7EFE9\"/><path d=\"M52 24C36 22 24 32 26 46C28 56 38 60 48 56\" stroke=\"#E07553\" stroke-width=\"11\" stroke-linecap=\"round\"/><path d=\"M54 22L60 18M56 26L62 26\" stroke=\"#C65C3B\" stroke-width=\"2.2\" stroke-linecap=\"round\"/><circle cx=\"48\" cy=\"24\" r=\"2\" fill=\"#262826\"/></svg>",
  "mushroom": "<svg viewBox=\"0 0 80 80\" fill=\"none\"><rect width=\"80\" height=\"80\" fill=\"#F3EFE7\"/><path d=\"M34 42H46L44 60H36L34 42Z\" fill=\"#E6DAC8\"/><path d=\"M18 42C18 28 28 20 40 20C52 20 62 28 62 42H18Z\" fill=\"#7E654B\"/><path d=\"M36 26L44 34M44 26L36 34\" stroke=\"#E6DAC8\" stroke-width=\"2.2\" stroke-linecap=\"round\"/></svg>"
} as const;
const exactIllustrations: Record<string,keyof typeof illustrations> = {"鸡蛋":"eggs","鸭蛋":"eggs","鹌鹑蛋":"eggs","牛奶":"milk","鲜牛奶":"milk","胡萝卜":"carrot","番茄":"tomato","西红柿":"tomato","苹果":"apple","西兰花":"broccoli","西蓝花":"broccoli","鸡胸肉":"chicken","牛肉":"beef","虾仁":"shrimp","冷冻虾仁":"shrimp","香菇":"mushroom","口蘑":"mushroom"};
export function FoodThumbnail({food,size=82}:{food:CatalogFood;size?:number}) {
  const [failedUrl,setFailedUrl]=useState<string>();
  const veg=food.category==="蔬菜", fruit=food.category==="水果", milk=food.category==="乳制品", fish=food.category==="水产海鲜";
  const icon=food.icon||(veg?"leaf":fruit?"apple-whole":milk?"bottle-water":fish?"fish":food.category==="肉食"?"drumstick-bite":"seedling");
  const tint=veg?"bg-kitchen-sage":fruit?"bg-danger-soft":milk?"bg-brand-soft":fish?"bg-info-soft":"bg-kitchen-sand";
  const color=veg||milk?"accent-brand":fruit?"accent-critical":fish?"accent-copy-muted":"accent-copy-muted";
  if(food.imageUrl&&food.imageUrl!==failedUrl)return <Image source={{uri:food.imageUrl}} onError={()=>setFailedUrl(food.imageUrl)} style={{width:size,height:size}} className="rounded-xl border border-line bg-kitchen-paper"/>;
  const illustration=exactIllustrations[food.name];
  if(illustration)return <View style={{width:size,height:size}} className="items-center justify-center overflow-hidden rounded-xl border border-line" accessible={false}><SvgXml xml={illustrations[illustration]} width={size-2} height={size-2}/></View>;
  return <View style={{width:size,height:size}} className={"items-center justify-center gap-1.5 rounded-xl border border-line "+tint}><FontAwesome6 name={icon as any} size={size>=70?33:21} colorClassName={color}/>{size>=70&&<Text className="max-w-[74px] text-center text-[10px] font-semibold text-copy-muted" numberOfLines={1}>{food.name}</Text>}</View>;
}
export function ReviewStepper({name,quantity,onReduce,onIncrease,onEdit,disabled=false}:{name:string;quantity:string;onReduce:()=>void;onIncrease:()=>void;onEdit:()=>void;disabled?:boolean}) {
  return <View className="flex-row items-center self-end rounded-[9px] border border-line bg-canvas">
    <TouchableOpacity accessibilityLabel={"减少"+name} disabled={disabled} onPress={onReduce} className="h-10 w-8 items-center justify-center" hitSlop={{top:2,bottom:2,left:4,right:0}}><Text className="text-base font-bold text-ink">−</Text></TouchableOpacity>
    <TouchableOpacity accessibilityLabel={"修改"+name+"数量"} disabled={disabled} onPress={onEdit} className="h-10 min-w-[60px] items-center justify-center border-x border-line bg-kitchen-paper px-2"><Text className={quantity?"text-[13px] font-bold text-ink":"text-xs font-semibold text-copy-muted"} style={{fontVariant:["tabular-nums"]}}>{quantity||"未知数量"}</Text></TouchableOpacity>
    <TouchableOpacity accessibilityLabel={"增加"+name} disabled={disabled} onPress={onIncrease} className="h-10 w-8 items-center justify-center" hitSlop={{top:2,bottom:2,left:0,right:4}}><Text className="text-base font-bold text-ink">+</Text></TouchableOpacity>
  </View>;
}
