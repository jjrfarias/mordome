using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Text;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

internal sealed class TicketLayout : IDisposable {
    sealed class Row {
        public string Text, Right;
        public bool Center, Large, Rule;
    }
    readonly List<Row> rows = new List<Row>();
    readonly Font normal, large;
    readonly StringFormat format = new StringFormat(StringFormat.GenericTypographic) {
        FormatFlags = StringFormatFlags.NoWrap | StringFormatFlags.MeasureTrailingSpaces
    };
    readonly float width;
    int next;

    public TicketLayout(Graphics g, float printableWidth, byte[] bytes) {
        // PrintDocument uses hundredths of an inch. Measure on the target driver.
        width = Math.Min(310f, printableWidth - 8);
        if (width < 90) throw new IOException("Papel estreito demais.");
        float points = Math.Max(8f, width * 0.032f);
        normal = new Font("Arial",points,FontStyle.Bold);
        large = new Font("Arial",points*1.22f,FontStyle.Bold);
        g.TextRenderingHint = TextRenderingHint.SingleBitPerPixelGridFit;
        bool center=false, emphasis=false;
        var text=new StringBuilder();
        string description=null;
        bool items=false;
        for(int i=0;i<bytes.Length;i++) {
            byte b=bytes[i];
            if(b==27 || b==29) {
                if(++i>=bytes.Length) throw new InvalidDataException();
                byte command=bytes[i];
                if(b==27 && command==64) { center=emphasis=false; continue; }
                if(++i>=bytes.Length) throw new InvalidDataException();
                if(b==27 && command==97) center=bytes[i]==1;
                if(b==29 && command==33) emphasis=bytes[i]!=0;
            } else if(b==10) {
                string line=text.ToString();
                text.Clear();
                if(line=="ITEM / DESCRICAO") items=true;
                // The legacy encoder splits item descriptions at 48 characters,
                // even mid-word. Reassemble them before fitting the paper.
                if(description!=null) {
                    if(description.Length%48==0 && line.Trim('-').Length>0 && !Regex.IsMatch(line,@"^[0-9.,]+ x R\$ ")) {
                        description+=line;
                        continue;
                    }
                    Add(g,description.Trim(),false,false);
                    description=null;
                }
                if(items && Regex.IsMatch(line,@"^\d{3,} ")) {
                    description=line;
                    continue;
                }
                Add(g,line.Trim(),center,emphasis);
            } else if(b>=32) text.Append((char)b);
        }
        if(description!=null) Add(g,description.Trim(),false,false);
        if(text.Length>0) Add(g,text.ToString(),center,emphasis);
        while(rows.Count>0 && rows[rows.Count-1].Text=="") rows.RemoveAt(rows.Count-1);
    }

    float Measure(Graphics g,string value,Font font) {
        return g.MeasureString(value,font,Int32.MaxValue,format).Width;
    }

    void Add(Graphics g,string value,bool center,bool big) {
        if(value.Length>=12 && value.Trim('-').Length==0) {
            rows.Add(new Row { Rule=true });
            return;
        }
        Font font=big ? large : normal;
        // Receipt totals are padded for a 48-column ESC/POS font.
        var columns=Regex.Match(value,@"^(.+?) {2,}((?:R\$ .*|VALOR(?: TOTAL)?))$");
        if(columns.Success) {
            string left=columns.Groups[1].Value, right=columns.Groups[2].Value;
            if(Measure(g,left+"  "+right,font)<=width) {
                rows.Add(new Row { Text=left,Right=right,Large=big });
                return;
            }
            Add(g,left,false,big);
            if(Measure(g,right,font)<=width) rows.Add(new Row { Text=" ",Right=right,Large=big });
            else Add(g,right,false,big);
            return;
        }
        while(Measure(g,value,font)>width && value.Length>1) {
            int lo=1, hi=value.Length;
            while(lo+1<hi) {
                int mid=(lo+hi)/2;
                if(Measure(g,value.Substring(0,mid),font)<=width) lo=mid; else hi=mid;
            }
            int space=value.LastIndexOf(' ',lo);
            int count=space>0 ? space : lo;
            rows.Add(new Row { Text=value.Substring(0,count),Center=center,Large=big });
            value=value.Substring(count).TrimStart();
        }
        rows.Add(new Row { Text=value,Center=center,Large=big });
    }

    public bool Page(Graphics g,float height) {
        g.TextRenderingHint=TextRenderingHint.SingleBitPerPixelGridFit;
        float y=3;
        int start=next;
        using(var pen=new Pen(Color.Black,0.95f)) {
            while(next<rows.Count) {
                Row row=rows[next];
                Font font=row.Large ? large : normal;
                float h=row.Rule ? 8 : row.Text=="" ? 7 : g.MeasureString("Ag",font,Int32.MaxValue,format).Height+2;
                if(y+h>height-3) {
                    if(next==start) throw new IOException("Altura de página insuficiente.");
                    return true;
                }
                if(row.Rule) g.DrawLine(pen,4,y+4,width+4,y+4);
                else {
                    float x=4+(row.Center ? (width-Measure(g,row.Text,font))/2 : 0);
                    g.DrawString(row.Text,font,Brushes.Black,x,y,format);
                    if(row.Right!=null) g.DrawString(row.Right,font,Brushes.Black,4+width-Measure(g,row.Right,font),y,format);
                }
                next++;
                y+=h;
            }
        }
        return false;
    }
    public void Dispose() { normal.Dispose(); large.Dispose(); format.Dispose(); }
}
